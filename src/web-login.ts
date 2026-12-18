/**
 * Browser sign-in for Trae CN — the credential path that does NOT need the
 * Trae desktop app.
 *
 * WHY
 * ---
 * Until now the plugin could only READ credentials the Trae desktop app had
 * already written, so a machine without that app had no way in: the card said
 * "signed out" and there was nothing to fix it with. But the app is only an
 * Electron shell around a plain browser OAuth flow (PKCE):
 *
 *   1. open an authorization URL carrying the device identity and a PKCE
 *      challenge,
 *   2. the browser logs in and redirects to a LOOPBACK callback,
 *   3. the callback's auth code is exchanged for a token pair.
 *
 * Every one of those steps is reproducible from outside the app, which is what
 * this module does. The flow was verified end to end against the live service
 * before this code was written (probe `trae-web-login-probe/poc/web-login-poc.mjs`):
 * the exchange returned a token pair, `GetUserInfo` named the account, a refresh
 * with a self-signed device proof was accepted, and a chat request made with the
 * token was answered.
 *
 * THE DEVICE IS PART OF THE CREDENTIAL
 * ------------------------------------
 * The service binds a token to the DEVICE that minted it: the refresh request
 * must carry a signature made with the SAME keypair the login sent, or the
 * server answers `20403 Token device not match` — which reads like a wrong key
 * and sends debugging in the wrong direction. The desktop app keeps that
 * keypair in its own `storage.json`; a browser login has no such file, so this
 * module mints its own P-256 keypair and keeps it in
 * `<dsh home>/.trae-web-identity.json` (mode 0600).
 *
 * The login exchange and the later refresh therefore MUST send the same
 * `DeviceInfo`. Both go through `traeDeviceInfoBodyFor()` so the two cannot
 * drift apart.
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { hostname } from 'node:os'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  parseTraeExchangeResult,
  refreshClientIdOf,
  refreshPlatformCodeOf,
  traeDeviceInfoBodyFor,
  type TraeRefreshDevice,
} from './refresh.ts'
import type { TraeCredential } from './auth.ts'

/** The web front door of Trae CN. */
export const TRAE_WEB_LOGIN_HOST = 'https://www.trae.cn'

/** The API host of Trae CN. */
export const TRAE_WEB_API_HOST = 'https://api.trae.cn'

/**
 * The client version the exchange announces.
 *
 * The service checks the announced IDE version against the client it knows, so
 * this has to be a version the service still answers. `3.4.30` is the version
 * the desktop app reported in its own `main.log` when the flow was probed, and
 * the same value the probe used successfully.
 */
export const TRAE_WEB_APP_VERSION = '3.4.30'

/**
 * The build version the authorization URL announces.
 *
 * `plugin_version` is the desktop app's build stamp, not the plugin's: the
 * authorization page echoes it back and the service reads it as "which client
 * build is asking". The probed build stamp is used verbatim.
 */
export const TRAE_WEB_BUILD_VERSION = '2.3.113839'

/** The path the authorization page redirects back to. */
export const TRAE_WEB_CALLBACK_PATH = '/authorize'

/** Where the self-signed device identity lives. */
export const TRAE_WEB_IDENTITY_FILENAME = '.trae-web-identity.json'

/**
 * How long a login may stay open.
 *
 * The desktop app's own local OAuth server gives a session 30 minutes, and
 * logging in means a human may have to scan a QR code or type a code. Five
 * minutes would expire under a real login, so the desktop's own margin is used.
 */
export const TRAE_WEB_LOGIN_TIMEOUT_MS = 30 * 60_000

/**
 * How many loopback ports a login tries before it gives up on the callback
 * server.
 *
 * The port is asked for as `0` — "any free port" — so a collision is rare, but
 * it happens (a port can be taken between the ask and the bind). Each attempt
 * asks the OS again, so a collision costs one retry instead of the whole login.
 */
export const TRAE_WEB_CALLBACK_PORT_ATTEMPTS = 3

/**
 * The port the redirect targets when NO callback server could be bound.
 *
 * Nothing listens there: the browser's redirect lands on a refused connection
 * and the user copies the URL out of the address bar. That is the manual
 * fallback, and it needs a syntactically valid absolute URL for the
 * authorization request.
 */
export const TRAE_WEB_MANUAL_CALLBACK_PORT = 54932

/** The device identity a browser login signs with. */
export interface TraeWebDeviceIdentity {
  /** 16-digit device id, the shape the service expects. */
  deviceId: string
  /** 64-hex machine id. */
  machineId: string
  /** PKCS#8 PEM of the P-256 key the device proof is signed with. */
  privateKeyPEM: string
  /** SPKI PEM of the same key; it travels in every `DeviceInfo`. */
  publicKeyPEM: string
}

/** Where the device identity is stored. */
export function traeWebIdentityPath(): string {
  return join(resolveDshHome(), TRAE_WEB_IDENTITY_FILENAME)
}

/**
 * Mint a fresh device identity.
 *
 * The id shapes follow what the service sees in the desktop app: a 16-digit
 * device id and a 64-hex machine id. They are random rather than derived from
 * the machine, because the service treats them as opaque labels — the thing
 * that binds a token to a device is the KEYPAIR, not the id.
 */
export function newTraeWebIdentity(): TraeWebDeviceIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const deviceId = String(BigInt(`0x${randomBytes(8).toString('hex')}`) % 10_000_000_000_000_000n + 1_000_000_000_000_000n)
  const machineId = createHash('sha256').update(`trae-web\0${hostname()}\0${randomUUID()}`).digest('hex')
  return {
    deviceId,
    machineId,
    privateKeyPEM: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPEM: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }
}

/**
 * Load the stored device identity, minting one on first use.
 *
 * The identity must SURVIVE across logins: a refresh signed with a different
 * key than the login is refused with `20403`, so minting a new keypair on every
 * run would make every browser credential expire unrecoverably after one
 * refresh. A file that cannot be parsed is replaced (the old key could not
 * produce a proof any more anyway), never left half-written.
 */
export async function loadTraeWebIdentity(path: string = traeWebIdentityPath()): Promise<TraeWebDeviceIdentity> {
  const raw = await readFile(path, 'utf8').catch(() => undefined)
  if (raw !== undefined) {
    const stored = parseStoredIdentity(raw)
    if (stored !== undefined) return stored
  }
  const identity = newTraeWebIdentity()
  await writeFileAtomic(path, `${JSON.stringify({ version: 1, ...identity }, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
  return identity
}

/**
 * Read the stored device identity WITHOUT minting one.
 *
 * `loadTraeWebIdentity` mints a fresh keypair when the file is missing, which
 * is right for a login and wrong for a diagnostic: a doctor that creates the
 * very file it is complaining about destroys the evidence, and the next login
 * would sign with a NEW key while the credential on disk was minted with the
 * old one — the refresh would then be refused with `20403 Token device not
 * match`. So the reader here reports "there is none" and lets the caller
 * decide what that means.
 */
export async function readTraeWebIdentity(path: string = traeWebIdentityPath()): Promise<TraeWebDeviceIdentity | undefined> {
  const raw = await readFile(path, 'utf8').catch(() => undefined)
  if (raw === undefined) return undefined
  return parseStoredIdentity(raw)
}

function parseStoredIdentity(raw: string): TraeWebDeviceIdentity | undefined {
  let document: unknown
  try {
    document = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof document !== 'object' || document === null || Array.isArray(document)) return undefined
  const record = document as Record<string, unknown>
  const deviceId = record['deviceId']
  const machineId = record['machineId']
  const privateKeyPEM = record['privateKeyPEM']
  const publicKeyPEM = record['publicKeyPEM']
  if (typeof deviceId !== 'string' || deviceId === '') return undefined
  if (typeof machineId !== 'string' || machineId === '') return undefined
  if (typeof privateKeyPEM !== 'string' || !privateKeyPEM.includes('PRIVATE KEY')) return undefined
  if (typeof publicKeyPEM !== 'string' || !publicKeyPEM.includes('PUBLIC KEY')) return undefined
  return { deviceId, machineId, privateKeyPEM, publicKeyPEM }
}

/**
 * The device block a browser login sends.
 *
 * It is built by the SAME helper the refresh uses, so the DeviceInfo of the
 * login and of every later refresh are the same block by construction.
 */
export function traeWebDeviceOf(identity: TraeWebDeviceIdentity): TraeRefreshDevice {
  return {
    deviceId: identity.deviceId,
    machineId: identity.machineId,
    deviceName: hostname(),
    deviceModel: 'PC',
    deviceBrand: 'PC',
    deviceCpu: 'x64',
    osVersion: webOsVersion(),
    appVersion: TRAE_WEB_APP_VERSION,
    deviceKeyPair: { privateKeyPEM: identity.privateKeyPEM, publicKeyPEM: identity.publicKeyPEM },
  }
}

/**
 * The OS string the login announces.
 *
 * The desktop client sends `Windows 11 Pro` on Windows, and the service reads
 * the field as a label rather than validating it — but a macOS machine that
 * announces Windows is a lie the service could start checking, so the value
 * follows the machine it runs on.
 */
export function webOsVersion(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows 11 Pro' : 'Linux'
}

/** The device type the login announces. */
export function webDeviceType(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'mac' : platform === 'win32' ? 'windows' : 'linux'
}

/** The PKCE pair of one login attempt. */
export interface TraeWebPkce {
  codeVerifier: string
  codeChallenge: string
}

/**
 * A fresh PKCE pair.
 *
 * `S256` is the method the authorization page expects; the verifier never
 * leaves this process and only the challenge travels in the URL.
 */
export function createTraeWebPkce(): TraeWebPkce {
  const codeVerifier = randomBytes(64).toString('base64url')
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
  return { codeVerifier, codeChallenge }
}

/** The authorization URL of one login attempt. */
export interface TraeWebAuthorizationInput {
  /** The loopback URL the browser comes back to. */
  callbackUrl: string
  /** The device the login is bound to. */
  identity: TraeWebDeviceIdentity
  /** The PKCE challenge. */
  codeChallenge: string
  /** Overridable for tests; a random id by default. */
  loginTraceId?: string
}

/**
 * Build the URL the user opens in a browser.
 *
 * The parameter set is the one the desktop app sends (measured from its own
 * request log): the device ids in both the `device_`/`x_device_` spellings, the
 * app version, and the PKCE challenge. `redirect: '0'` matters — it tells the
 * authorization page not to redirect itself and to hand the code to the
 * loopback callback instead.
 */
export function buildTraeWebAuthorizationUrl(input: TraeWebAuthorizationInput): string {
  const query = new URLSearchParams({
    login_version: '1',
    auth_from: 'trae',
    login_channel: 'native_ide',
    plugin_version: TRAE_WEB_BUILD_VERSION,
    auth_type: 'local',
    client_id: refreshClientIdOf('cn'),
    redirect: '0',
    login_trace_id: input.loginTraceId ?? randomUUID(),
    auth_callback_url: input.callbackUrl,
    machine_id: input.identity.machineId,
    device_id: input.identity.deviceId,
    x_device_id: input.identity.deviceId,
    x_machine_id: input.identity.machineId,
    x_device_brand: 'PC',
    x_device_type: webDeviceType(),
    x_os_version: webOsVersion(),
    x_env: '',
    x_app_version: TRAE_WEB_APP_VERSION,
    x_app_type: 'stable',
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
    channel_name: 'common',
  })
  return `${TRAE_WEB_LOGIN_HOST}/authorization?${query.toString()}`
}

/** What the authorization page sends back. */
export interface TraeWebCallback {
  /** The auth code, when the page reported success. */
  authCode?: string
  /** The service's error code, when it reported failure. */
  errorCode?: string
  /** The service's error text, when it reported failure. */
  errorMessage?: string
}

/**
 * Read the auth code out of the callback query.
 *
 * The query carries `authCodeInfo`, a JSON blob that the page encodes TWICE
 * (once by the client, once by the page). Both encodings are accepted, and the
 * plain form is accepted too, because the page has shipped all three: a parse
 * that only handles the double-encoded form fails on a plain one with "no auth
 * code" and sends the user round the loop for nothing.
 */
export function parseTraeWebCallback(search: string): TraeWebCallback {
  const params = callbackParams(search)
  const errorCode = firstString(params, 'error_code', 'errorCode')
  const errorMessage = firstString(params, 'error_msg', 'errorMsg')
  const authCode = authCodeOf(params['authCodeInfo'] ?? params['authcodeinfo'])
  if (authCode !== undefined) return { authCode }
  if (errorCode !== undefined || errorMessage !== undefined) {
    return {
      ...errorCode === undefined ? {} : { errorCode },
      ...errorMessage === undefined ? {} : { errorMessage },
    }
  }
  return {}
}

function callbackParams(search: string): Record<string, string> {
  const query = search.startsWith('?') ? search.slice(1) : search
  if (query === '') return {}
  // The desktop client decodes the WHOLE query before parsing it, which is what
  // turns a double-encoded value into a JSON string. That step throws on a
  // malformed escape, and then the raw query is the only thing left to try.
  for (const candidate of [safeDecode(query), query]) {
    const params = paramsOf(candidate)
    if (params !== undefined) return params
  }
  return {}
}

function paramsOf(query: string): Record<string, string> | undefined {
  try {
    return Object.fromEntries(new URLSearchParams(query).entries())
  } catch {
    return undefined
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function firstString(params: Record<string, string>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = params[key]
    if (value !== undefined && value.trim() !== '') return value.trim()
  }
  return undefined
}

function authCodeOf(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === '') return undefined
  for (const candidate of [safeDecode(raw), raw]) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const code = (parsed as Record<string, unknown>)['AuthCode']
        if (typeof code === 'string' && code !== '') return code
      }
    } catch {
      // Not JSON in this shape; try the next one.
    }
  }
  return undefined
}

/** The token pair a login produced. */
export interface TraeWebTokenSet {
  accessToken: string
  refreshToken?: string
  expiresAtMs: number
  refreshExpiresAtMs?: number
}

/** What the service says about the account behind a token. */
export interface TraeWebUserInfo {
  userId: string
  accountName?: string
  /** The store country the account belongs to (`CN`, `SG`, ...). */
  region?: string
}

/** The exchange step, injectable so tests never touch the network. */
export type TraeWebExchange = (input: {
  authCode: string
  codeVerifier: string
  identity: TraeWebDeviceIdentity
}) => Promise<TraeWebTokenSet>

/** The user-info step, injectable so tests never touch the network. */
export type TraeWebUserInfoFetcher = (input: { accessToken: string }) => Promise<TraeWebUserInfo>

/**
 * Exchange the auth code for a token pair.
 *
 * The body is the one the desktop client sends on the same endpoint; the
 * `x-cloudide-token` header is present but empty, exactly as in the probe that
 * worked.
 */
export const exchangeTraeWebAuthCode: TraeWebExchange = async (input) => {
  const response = await fetch(`${TRAE_WEB_API_HOST}/trae/api/v3/oauth/ExchangeToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cloudide-token': '' },
    body: JSON.stringify({
      ClientID: refreshClientIdOf('cn'),
      AuthCode: input.authCode,
      CodeVerifier: input.codeVerifier,
      DeviceInfo: traeDeviceInfoBodyFor('cn', traeWebDeviceOf(input.identity)),
      IDEVersion: TRAE_WEB_APP_VERSION,
    }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    throw new Error(`Trae web login exchange failed (HTTP ${response.status})`)
  }
  const payload: unknown = await response.json()
  const outcome = parseTraeExchangeResult(payload as Record<string, unknown>, 'Trae web login exchange')
  return {
    accessToken: outcome.accessToken,
    ...outcome.refreshToken === undefined ? {} : { refreshToken: outcome.refreshToken },
    expiresAtMs: outcome.expiresAtMs,
    ...outcome.refreshExpiresAtMs === undefined ? {} : { refreshExpiresAtMs: outcome.refreshExpiresAtMs },
  }
}

/**
 * Ask the service who the token belongs to.
 *
 * The account name is what the card shows, and the region decides which store
 * the credential belongs to — both come from here, so a browser login lands in
 * the same place a desktop login would.
 */
export const fetchTraeWebUserInfo: TraeWebUserInfoFetcher = async (input) => {
  const response = await fetch(`${TRAE_WEB_API_HOST}/cloudide/api/v3/trae/GetUserInfo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cloudide-token': input.accessToken },
    body: JSON.stringify({ ReqSource: 'IDE', IDEVersion: TRAE_WEB_APP_VERSION, GetUIDFusionInfo: true }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    throw new Error(`Trae web login user info failed (HTTP ${response.status})`)
  }
  const payload: unknown = await response.json()
  const record = (payload as Record<string, unknown>)['Result']
  const result = typeof record === 'object' && record !== null && !Array.isArray(record)
    ? (record as Record<string, unknown>)
    : (payload as Record<string, unknown>)
  const nested = result['Data']
  const nestedUser = typeof nested === 'object' && nested !== null && !Array.isArray(nested)
    ? (nested as Record<string, unknown>)['UserInfo']
    : undefined
  const userRecord = typeof nestedUser === 'object' && nestedUser !== null && !Array.isArray(nestedUser)
    ? (nestedUser as Record<string, unknown>)
    : undefined
  const userId = firstText(result['UserID'], userRecord?.['UserID'])
  if (userId === undefined) {
    // A token the service will not name is a token the plugin cannot file: the
    // account id is what binds a credential to an account row, and a copy
    // without one would show up as an unnamed second row for the same person.
    throw new Error('Trae web login did not return an account id')
  }
  const accountName = firstText(result['Name'], userRecord?.['Name'])
  const region = firstText(result['StoreCountry'], userRecord?.['StoreCountry'])
  return {
    userId,
    ...accountName === undefined ? {} : { accountName },
    ...region === undefined ? {} : { region },
  }
}

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/**
 * Build the credential a browser login yields.
 *
 * `source: 'web'` is what tells the rest of the plugin that this credential
 * belongs to the plugin's own device identity and not to a Trae app install.
 */
export function traeWebCredentialOf(tokens: TraeWebTokenSet, info: TraeWebUserInfo): TraeCredential {
  return {
    accessToken: tokens.accessToken,
    ...tokens.refreshToken === undefined ? {} : { refreshToken: tokens.refreshToken },
    userId: info.userId,
    ...info.accountName === undefined ? {} : { accountName: info.accountName },
    host: TRAE_WEB_API_HOST,
    ...info.region === undefined ? {} : { userRegion: info.region },
    expiresAtMs: tokens.expiresAtMs,
    ...tokens.refreshExpiresAtMs === undefined ? {} : { refreshExpiresAtMs: tokens.refreshExpiresAtMs },
    edition: 'cn',
    source: 'web',
  }
}

/** How far along a login attempt is. */
export type TraeWebLoginPhase = 'pending' | 'signed-in' | 'failed' | 'expired' | 'cancelled'

/** The state of one login attempt. */
export interface TraeWebLoginStatus {
  sessionId: string
  phase: TraeWebLoginPhase
  /** The URL the user has to open. */
  authUrl: string
  /** The loopback URL the browser comes back to. */
  callbackUrl: string
  /** The account name, once the login succeeded. */
  accountName?: string
  /** Why it failed, once it did. */
  error?: string
  /** When the attempt stops being valid. */
  expiresAtMs: number
}

/** What a started login attempt looks like from the outside. */
export interface TraeWebLoginStart {
  sessionId: string
  authUrl: string
  callbackUrl: string
  expiresAtMs: number
}

/**
 * Open a URL in the user's default browser.
 *
 * `explorer.exe` is the Windows answer: `cmd /c start` would swallow the
 * first quoted argument as a window title, and the URL carries a query string
 * that must survive intact. The child is detached and its output ignored, so
 * the plugin never waits on the browser and never inherits its console.
 *
 * Returns `false` when the browser could not be started — the caller still
 * shows the URL, so a failed launch is not a failed login.
 */
export function openBrowserUrl(url: string): boolean {
  const [command, args] = process.platform === 'darwin'
    ? ['open', [url]] as const
    : process.platform === 'win32'
      ? ['explorer.exe', [url]] as const
      : ['xdg-open', [url]] as const
  try {
    const child = spawn(command, [...args], { detached: true, stdio: 'ignore' })
    child.unref()
    return true
  } catch {
    return false
  }
}

/** How the manager is wired up. */
export interface TraeWebLoginManagerOptions {
  /** Called with the credential the login produced. */
  importCredential: (credential: TraeCredential) => Promise<void>
  /** Where the device identity lives; overridable for tests. */
  identityPath?: string
  /** How long an attempt stays open. */
  timeoutMs?: number
  /** The exchange step; overridable for tests. */
  exchange?: TraeWebExchange
  /** The user-info step; overridable for tests. */
  userInfo?: TraeWebUserInfoFetcher
  /** Opens the authorization URL in the user's browser. */
  openBrowser?: (url: string) => void
  /**
   * Binds the callback port; overridable for tests.
   *
   * The seam exists because the "no port available" fallback cannot be
   * provoked for real — the OS hands out a free port almost always. A test
   * that always rejects here drives exactly the path a locked-down machine
   * takes, without racing the OS for a port.
   */
  listen?: (server: Server) => Promise<number>
}

interface TraeWebLoginSession {
  id: string
  authUrl: string
  callbackUrl: string
  phase: TraeWebLoginPhase
  accountName?: string
  error?: string
  expiresAtMs: number
  /**
   * The loopback callback server, when one could be bound.
   *
   * ABSENT when every port was refused — the attempt then runs in MANUAL mode
   * only, and the user pastes the redirect URL back into the card.
   */
  server?: Server | undefined
  /** The PKCE pair of this attempt; the manual path needs the verifier. */
  pkce: TraeWebPkce
  /** The device this attempt is bound to; the manual path signs with it. */
  identity: TraeWebDeviceIdentity
  timer?: NodeJS.Timeout | undefined
}

/**
 * Drives browser logins: one loopback callback server per attempt, one
 * credential out per successful attempt.
 *
 * The manager owns the whole round trip — start, poll, cancel — so both
 * callers (the card and the CLI) can share it instead of each re-implementing
 * the callback server.
 */
export class TraeWebLoginManager {
  private readonly sessions = new Map<string, TraeWebLoginSession>()
  private readonly timeoutMs: number
  private readonly exchange: TraeWebExchange
  private readonly userInfo: TraeWebUserInfoFetcher
  private readonly openBrowser: (url: string) => void
  private readonly listen: (server: Server) => Promise<number>

  constructor(private readonly options: TraeWebLoginManagerOptions) {
    this.timeoutMs = options.timeoutMs ?? TRAE_WEB_LOGIN_TIMEOUT_MS
    this.exchange = options.exchange ?? exchangeTraeWebAuthCode
    this.userInfo = options.userInfo ?? fetchTraeWebUserInfo
    this.openBrowser = options.openBrowser ?? openBrowserUrl
    this.listen = options.listen ?? (server => this.listenOn(server))
  }

  /**
   * Open a login attempt.
   *
   * The callback server is listening BEFORE the URL is handed out, so the
   * browser can never arrive at a closed port.
   *
   * `open: false` keeps the browser closed. The URL is still returned and the
   * attempt still works — the user opens it wherever they like and pastes the
   * redirect URL back — which is what a headless box or an SSH session needs.
   */
  async start(options?: { open?: boolean }): Promise<TraeWebLoginStart> {
    const identity = await loadTraeWebIdentity(this.options.identityPath)
    const pkce = createTraeWebPkce()
    const session = await this.openSession(pkce, identity, options?.open !== false)
    return {
      sessionId: session.id,
      authUrl: session.authUrl,
      callbackUrl: session.callbackUrl,
      expiresAtMs: session.expiresAtMs,
    }
  }

  /** The state of one attempt, or `undefined` when it is unknown. */
  status(sessionId: string): TraeWebLoginStatus | undefined {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return undefined
    return {
      sessionId: session.id,
      phase: session.phase,
      authUrl: session.authUrl,
      callbackUrl: session.callbackUrl,
      ...session.accountName === undefined ? {} : { accountName: session.accountName },
      ...session.error === undefined ? {} : { error: session.error },
      expiresAtMs: session.expiresAtMs,
    }
  }

  /** Give up on one attempt; the callback server is closed. */
  cancel(sessionId: string): boolean {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return false
    this.settle(session, 'cancelled', { error: 'login cancelled' })
    return true
  }

  /**
   * Complete an attempt from a REDIRECT URL the user pasted back.
   *
   * This is the fallback for the two cases the loopback server cannot cover:
   * the browser is on another machine (an SSH box, a phone), and the callback
   * server could not be bound at all. The pasted URL carries the same auth
   * code the browser would have delivered, so the exchange is identical — the
   * PKCE verifier and the device identity of THIS attempt are used, so the
   * token still binds to the device that asked for it.
   *
   * Returns the attempt's state, or `undefined` when the attempt is unknown.
   */
  async submitCallback(sessionId: string, pastedUrl: string): Promise<TraeWebLoginStatus | undefined> {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return undefined
    if (session.phase !== 'pending') return this.status(sessionId)
    const callback = parseTraeWebCallback(callbackSearchOf(pastedUrl))
    if (callback.authCode === undefined) {
      const reason = callback.errorCode === undefined
        ? 'the pasted callback URL carries no auth code'
        : `the authorization page reported ${callback.errorCode}${callback.errorMessage === undefined ? '' : ` (${callback.errorMessage})`}`
      this.settle(session, 'failed', { error: reason })
      return this.status(sessionId)
    }
    const outcome = await this.complete(session, callback.authCode)
    this.settle(session, outcome.error === undefined ? 'signed-in' : 'failed', {
      ...outcome.error === undefined ? {} : { error: outcome.error },
      ...outcome.accountName === undefined ? {} : { accountName: outcome.accountName },
    })
    return this.status(sessionId)
  }

  /** Close every open attempt; used when the plugin shuts down. */
  dispose(): void {
    for (const session of [...this.sessions.values()]) {
      this.settle(session, 'cancelled', { error: 'login cancelled' })
    }
  }

  private async openSession(pkce: TraeWebPkce, identity: TraeWebDeviceIdentity, open: boolean): Promise<TraeWebLoginSession> {
    const session: TraeWebLoginSession = {
      id: randomUUID(),
      authUrl: '',
      callbackUrl: '',
      phase: 'pending' as TraeWebLoginPhase,
      expiresAtMs: Date.now() + this.timeoutMs,
      pkce,
      identity,
    }
    const port = await this.listenWithFallback(session)
    session.callbackUrl = `http://127.0.0.1:${port}${TRAE_WEB_CALLBACK_PATH}`
    session.authUrl = buildTraeWebAuthorizationUrl({ callbackUrl: session.callbackUrl, identity, codeChallenge: pkce.codeChallenge })
    session.server?.on('request', (request, response) => {
      void this.onCallback(session, request, response)
    })
    session.timer = setTimeout(() => {
      this.settle(session, 'expired', { error: 'login timed out' })
    }, this.timeoutMs)
    session.timer.unref?.()
    this.sessions.set(session.id, session)
    if (open) this.openBrowser(session.authUrl)
    return session
  }

  /**
   * Bind a callback port, retrying, and fall back to a manual-only attempt.
   *
   * The fallback matters because the port is the ONLY thing that can fail here:
   * without a server the authorization page cannot deliver its code, so the
   * attempt would die on a detail the user cannot see. A manual attempt still
   * produces a usable authorization URL — the user pastes the redirect back.
   */
  private async listenWithFallback(session: TraeWebLoginSession): Promise<number> {
    for (let attempt = 0; attempt < TRAE_WEB_CALLBACK_PORT_ATTEMPTS; attempt += 1) {
      const server = createServer()
      try {
        const port = await this.listen(server)
        session.server = server
        return port
      } catch {
        server.close()
      }
    }
    session.server = undefined
    return TRAE_WEB_MANUAL_CALLBACK_PORT
  }

  private listenOn(server: Server): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.removeListener('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        server.removeListener('error', onError)
        const address = server.address()
        resolve(typeof address === 'object' && address !== null ? address.port : 0)
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(0, '127.0.0.1')
    })
  }

  private async onCallback(
    session: TraeWebLoginSession,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== TRAE_WEB_CALLBACK_PATH) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('not found')
      return
    }
    const callback = parseTraeWebCallback(url.search)
    if (callback.authCode === undefined) {
      const reason = callback.errorCode === undefined
        ? 'the authorization page returned no auth code'
        : `the authorization page reported ${callback.errorCode}${callback.errorMessage === undefined ? '' : ` (${callback.errorMessage})`}`
      this.reply(response, htmlPage('登录未完成', reason, false))
      this.settleAfterResponse(response, session, 'failed', { error: reason })
      return
    }
    const outcome = await this.complete(session, callback.authCode)
    if (outcome.error === undefined) {
      this.reply(response, htmlPage('登录完成', '凭据已保存，可以关闭这个页面了。', true))
      this.settleAfterResponse(response, session, 'signed-in', {
        ...outcome.accountName === undefined ? {} : { accountName: outcome.accountName },
      })
      return
    }
    this.reply(response, htmlPage('登录失败', outcome.error, false))
    this.settleAfterResponse(response, session, 'failed', { error: outcome.error })
  }

  /**
   * Exchange an auth code and store the credential it buys.
   *
   * Both ways in end here — the loopback callback and the pasted redirect URL
   * — so they cannot drift apart in what they send (the attempt's own PKCE
   * verifier and device identity) or in what they store.
   *
   * Returns the failure reason, or `undefined` when the login succeeded, plus
   * the account name it learned.
   *
   * It does NOT close the attempt out: the caller decides WHEN, because the
   * loopback path still owes the browser a page, and closing the callback
   * server with the response still in flight tears the socket down under the
   * browser.
   */
  private async complete(session: TraeWebLoginSession, authCode: string): Promise<{ error?: string, accountName?: string }> {
    try {
      const tokens = await this.exchange({
        authCode,
        codeVerifier: session.pkce.codeVerifier,
        identity: session.identity,
      })
      const info = await this.userInfo({ accessToken: tokens.accessToken })
      await this.options.importCredential(traeWebCredentialOf(tokens, info))
      return { ...info.accountName === undefined ? {} : { accountName: info.accountName } }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { error: reason }
    }
  }

  /** Write the page the browser lands on. */
  private reply(response: ServerResponse, html: string): void {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end(html)
  }

  /**
   * Close the attempt out once the browser has its answer.
   *
   * Settling closes the callback server, and a server closed with the response
   * still in flight tears the socket down under the browser: the page arrives
   * as a broken connection instead of "登录完成". So the attempt is closed out
   * AFTER the response has been flushed.
   */
  private settleAfterResponse(
    response: ServerResponse,
    session: TraeWebLoginSession,
    phase: TraeWebLoginPhase,
    extra: { accountName?: string, error?: string },
  ): void {
    if (response.writableEnded) {
      this.settle(session, phase, extra)
      return
    }
    response.once('finish', () => { this.settle(session, phase, extra) })
  }

  /** Close an attempt out with its final state. */
  private settle(
    session: TraeWebLoginSession,
    phase: TraeWebLoginPhase,
    extra: { accountName?: string, error?: string },
  ): void {
    if (session.phase !== 'pending') return
    session.phase = phase
    if (extra.accountName !== undefined) session.accountName = extra.accountName
    if (extra.error !== undefined) session.error = extra.error
    if (session.timer !== undefined) {
      clearTimeout(session.timer)
      session.timer = undefined
    }
    session.server?.close()
    // Only the IDLE sockets are closed: a socket that is still carrying the
    // answer to the browser is not idle, and killing it would turn "登录完成"
    // into a broken connection.
    session.server?.closeIdleConnections?.()
  }
}

/**
 * The query part of a pasted redirect URL.
 *
 * The user pastes whatever the browser shows, and that is not always a URL:
 * a hand-copied `?code=…&state=…` or a bare `code=…` is just as common. All
 * three shapes are accepted, because the point of the fallback is to work when
 * the round trip is inconvenient, not to demand a particular paste.
 */
export function callbackSearchOf(pasted: string): string {
  const text = pasted.trim()
  if (text === '') return ''
  const at = text.indexOf('?')
  if (at !== -1) return text.slice(at + 1)
  const bare = text.replace(/^[&?]+/u, '')
  return bare.includes('=') ? bare : ''
}

/**
 * The page the browser lands on after the callback.
 *
 * It says what actually happened — the exchange can still fail AFTER the
 * browser redirected, so a page that always says "登录完成" would report a
 * success the plugin does not have.
 */
function htmlPage(title: string, detail: string, ok: boolean): string {
  const escaped = detail.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    `<title>${title}</title></head>`,
    '<body style="font:16px/1.6 system-ui,sans-serif;padding:48px;color:#1f2328">',
    `<h1 style="font-size:20px;margin:0 0 12px">${title}</h1>`,
    `<p style="margin:0">${escaped}</p>`,
    ok ? '<p style="margin-top:24px;color:#656d76">可以关闭这个页面了。</p>' : '',
    '</body></html>',
  ].join('')
}
