/**
 * `dsh-trae-connect` — the browser login, without the panel.
 *
 * The panel can log in to Trae, but a panel is a bad place to do it from: a
 * headless box, an SSH session, or a machine whose Trae app is not installed
 * has no panel to press. This CLI is the same login with the screen and the
 * mouse taken away — the user opens the authorization URL wherever they like
 * and pastes the redirect back, and the credential lands in the SAME file the
 * panel reads, so the panel picks it up without a second sign-in.
 *
 * What it prints is safe to paste into a public issue: account names, account
 * ids and device ids are described by SHAPE (see `redact.ts`), never by value.
 */

import { realpathSync } from 'node:fs'
import type { Server } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import {
  TraeCredentialStore,
  readOwnCredentials,
  traeAccountId,
  traeOwnAuthPath,
} from './auth.ts'
import { describeIdShape, describeNameShape, maskUserPath } from './redact.ts'
import type { TraeRegion } from './region.ts'
import {
  TraeWebLoginManager,
  openBrowserUrl,
  readTraeWebIdentity,
  type TraeWebExchange,
  type TraeWebLoginStart,
  type TraeWebLoginStatus,
  type TraeWebUserInfoFetcher,
} from './web-login.ts'

/** Everything the CLI needs from the world around it. */
export interface TraeCliIo {
  /** One line of ordinary output. */
  out: (line: string) => void
  /** One line of trouble. */
  err: (line: string) => void
  /** One line from the user; `null` when there is nothing left to read. */
  readLine: (signal?: AbortSignal) => Promise<string | null>
  /** Opens a URL in the user's browser; `false` when it could not be started. */
  openBrowser: (url: string) => boolean
}

/** The seams the tests replace. */
export interface TraeCliOptions {
  /** Where the plugin keeps its own copy of the credential. */
  ownPath?: string
  /** Where the plugin keeps its web device identity. */
  identityPath?: string
  /** The token exchange — the network seam. */
  exchange?: TraeWebExchange
  /** The account lookup — the network seam. */
  userInfo?: TraeWebUserInfoFetcher
  /** Binds the callback port — the loopback seam. */
  listen?: (server: Server) => Promise<number>
}

const EXIT_OK = 0
const EXIT_FAILED = 1
const EXIT_USAGE = 2

const USAGE = [
  '用法：',
  '  dsh-trae-connect login [--no-browser] [--region cn]   在浏览器里登录 Trae，凭据写进插件自己的文件',
  '  dsh-trae-connect status [--region cn]                 看看插件自己的凭据文件里有什么',
  '  dsh-trae-connect doctor [--region cn]                 检查网页凭据现在能不能刷新',
  '  dsh-trae-connect logout [--region cn]                 删除插件自己的那份凭据',
  '  dsh-trae-connect help                                 这段说明',
  '',
  'login 不需要 Trae 桌面端：授权链接会打印出来，自己打开也行；授权完成后把浏览器跳转到的',
  '地址整行粘贴回来即可。面板读的是同一个文件，登录一次两边都能用。',
].join('\n')

/** A mistake in how the CLI was called — not a failure of the login itself. */
class UsageError extends Error {}

interface CliFlags {
  region: TraeRegion
  noBrowser: boolean
}

/**
 * Run one command.
 *
 * The return value is the process exit code: `0` for success, `1` for a login
 * that did not complete, `2` for a mistake in the arguments.
 */
export async function runTraeConnect(
  argv: readonly string[],
  io: TraeCliIo,
  options: TraeCliOptions = {},
): Promise<number> {
  const [command = 'help', ...rest] = argv
  try {
    switch (command) {
      case 'help':
      case '--help':
      case '-h':
        io.out(USAGE)
        return EXIT_OK
      case 'login':
        return await commandLogin(rest, io, options)
      case 'status':
        return await commandStatus(rest, io, options)
      case 'doctor':
        return await commandDoctor(rest, io, options)
      case 'logout':
        return await commandLogout(rest, io, options)
      default:
        io.err(`未知命令：${command}`)
        io.err(USAGE)
        return EXIT_USAGE
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(error.message)
      io.err(USAGE)
      return EXIT_USAGE
    }
    io.err(reasonOf(error))
    return EXIT_FAILED
  }
}

/**
 * The browser login.
 *
 * Two ways to finish, because half the machines have no browser to open and
 * the other half has a browser that cannot reach a loopback port:
 *
 * - the browser lands on the loopback callback itself (the normal path), or
 * - the user copies the address bar of the redirected page and pastes it back.
 */
async function commandLogin(
  args: readonly string[],
  io: TraeCliIo,
  options: TraeCliOptions,
): Promise<number> {
  const flags = parseFlags(args)
  const ownPath = options.ownPath ?? traeOwnAuthPath(flags.region)
  const store = storeFor(flags.region, ownPath)
  const manager = new TraeWebLoginManager({
    importCredential: async (credential) => {
      await store.importWebCredential(credential)
    },
    openBrowser: (url) => {
      io.openBrowser(url)
    },
    ...options.exchange === undefined ? {} : { exchange: options.exchange },
    ...options.userInfo === undefined ? {} : { userInfo: options.userInfo },
    ...options.listen === undefined ? {} : { listen: options.listen },
    ...options.identityPath === undefined ? {} : { identityPath: options.identityPath },
  })

  let session: TraeWebLoginStart
  try {
    session = await manager.start({ open: !flags.noBrowser })
  } catch (error) {
    io.err(`登录没能开始：${reasonOf(error)}`)
    return EXIT_FAILED
  }

  io.out('在浏览器里打开这个链接完成授权：')
  io.out(session.authUrl)
  if (flags.noBrowser) {
    io.out('（--no-browser：没有自动打开浏览器，请自己复制上面的链接。）')
  }
  io.out('')
  io.out('授权完成后回到这里，把浏览器跳转到的地址整行粘贴进来：')
  io.out('（直接回车＝等浏览器自己回调 localhost；没有浏览器就粘贴。）')

  const status = await completeLogin(manager, session.sessionId, io)
  if (status === undefined || status.phase === 'pending') {
    io.err('登录没有完成：没有收到授权回调。')
    io.err('链接还在有效期内，可以重新跑一次 login。')
    return EXIT_FAILED
  }
  if (status.phase !== 'signed-in') {
    io.err(`登录失败：${status.error ?? phaseText(status.phase)}`)
    return EXIT_FAILED
  }
  io.out('登录成功。')
  if (status.accountName !== undefined) {
    io.out(`账号：${describeNameShape(status.accountName)}`)
  }
  io.out(`凭据文件：${maskUserPath(ownPath)}`)
  io.out('面板里的账号卡片现在可以选这个网页账号了；面板没显示的话，回面板点一次刷新。')
  return EXIT_OK
}

/**
 * Wait for whichever finishes first: the browser's own callback, or a pasted
 * address.
 */
async function completeLogin(
  manager: TraeWebLoginManager,
  sessionId: string,
  io: TraeCliIo,
): Promise<TraeWebLoginStatus | undefined> {
  const controller = new AbortController()
  const pasted = io.readLine(controller.signal).then((text) => ({ kind: 'line' as const, text }))
  const settled = waitForSettled(manager, sessionId, controller.signal).then((status) => ({
    kind: 'settled' as const,
    status,
  }))
  const first = await Promise.race([pasted, settled])
  if (first.kind === 'settled') {
    controller.abort()
    return first.status
  }
  if (first.text === null || first.text.trim() === '') {
    // stdin is at EOF: only the browser's own callback can finish this attempt.
    const finished = await settled
    controller.abort()
    return finished.status
  }
  controller.abort()
  return await manager.submitCallback(sessionId, first.text)
}

/** Poll the manager until the attempt leaves the `pending` phase. */
async function waitForSettled(
  manager: TraeWebLoginManager,
  sessionId: string,
  signal: AbortSignal,
): Promise<TraeWebLoginStatus | undefined> {
  while (!signal.aborted) {
    const status = manager.status(sessionId)
    if (status !== undefined && status.phase !== 'pending') return status
    await delay(200, signal)
  }
  return manager.status(sessionId)
}

/** What the plugin keeps — and only what the plugin keeps. */
async function commandStatus(
  args: readonly string[],
  io: TraeCliIo,
  options: TraeCliOptions,
): Promise<number> {
  const flags = parseFlags(args)
  const ownPath = options.ownPath ?? traeOwnAuthPath(flags.region)
  const credentials = await readOwnCredentials(ownPath)
  io.out(`凭据文件：${maskUserPath(ownPath)}`)
  if (credentials.length === 0) {
    io.out('没有已登录的账号。')
    io.out('跑一次 dsh-trae-connect login 就能用浏览器登录。')
    return EXIT_OK
  }
  io.out(`已登录的账号（${credentials.length}）：`)
  for (const credential of credentials) {
    io.out(
      `  - ${sourceLabel(credential.source)} · 账号名 ${describeNameShape(credential.accountName ?? credential.userId)}` +
        ` · 账号 id ${describeIdShape(traeAccountId(credential))} · ${expiryText(credential.expiresAtMs)}`,
    )
  }
  io.out('')
  io.out('（这里只列插件自己保存的副本；桌面端自己的登录在面板的账号卡片里看。）')
  return EXIT_OK
}

/**
 * Whether a web credential could still be refreshed.
 *
 * The web device identity is not decoration: the refresh request is signed
 * with the private key from the file written at login time, and the server
 * compares it with the device id the token was issued to. Lose the file and
 * the refresh is refused (`20403 Token device not match`) — so the check is
 * worth having before a day of work hits an expired token.
 */
async function commandDoctor(
  args: readonly string[],
  io: TraeCliIo,
  options: TraeCliOptions,
): Promise<number> {
  const flags = parseFlags(args)
  const ownPath = options.ownPath ?? traeOwnAuthPath(flags.region)
  const identityPath = options.identityPath ?? undefined
  const credentials = await readOwnCredentials(ownPath)
  const web = credentials.filter((credential) => credential.source === 'web')
  io.out(`凭据文件：${maskUserPath(ownPath)}`)
  if (web.length === 0) {
    io.out('没有网页凭据：网页登录没用过，或者已经被登出。')
    io.out('跑一次 dsh-trae-connect login 就能补上。')
    return EXIT_OK
  }
  io.out(`网页凭据：${web.length} 个`)
  const identity = await readTraeWebIdentity(identityPath)
  let broken = false
  if (identity === undefined) {
    broken = true
    io.out('  - 设备身份：缺失')
    io.out('    刷新要用当初登录时那把私钥签名，缺了它刷新会被拒（20403 Token device not match）。')
    io.out('    重新跑一次 dsh-trae-connect login 就能重新绑定一台设备。')
  } else {
    io.out(
      `  - 设备身份：已就绪（device id ${describeIdShape(identity.deviceId)}` +
        `，machine id ${describeIdShape(identity.machineId)}）`,
    )
  }
  for (const credential of web) {
    io.out(
      `  - 账号名 ${describeNameShape(credential.accountName ?? credential.userId)}` +
        ` · 账号 id ${describeIdShape(traeAccountId(credential))} · ${expiryText(credential.expiresAtMs)}`,
    )
  }
  io.out(broken ? '结论：网页凭据现在刷新不了。' : '结论：网页凭据可以刷新。')
  return broken ? EXIT_FAILED : EXIT_OK
}

/** Delete the plugin's own copy. The desktop app's own login is untouched. */
async function commandLogout(
  args: readonly string[],
  io: TraeCliIo,
  options: TraeCliOptions,
): Promise<number> {
  const flags = parseFlags(args)
  const ownPath = options.ownPath ?? traeOwnAuthPath(flags.region)
  const before = await readOwnCredentials(ownPath)
  const store = storeFor(flags.region, ownPath)
  await store.logout()
  io.out(`已删除插件自己的凭据文件：${maskUserPath(ownPath)}`)
  if (before.length > 0) {
    io.out(`（${before.length} 个账号的副本已删除；Trae 桌面端自己的登录没有被改动。）`)
  } else {
    io.out('（本来就没有副本。）')
  }
  return EXIT_OK
}

/**
 * A store pointed at one file.
 *
 * The refresh callback is never called from this CLI: `status`, `doctor` and
 * `logout` only read or delete, and `login` writes through `importWebCredential`
 * rather than through the store's refresh path.
 */
function storeFor(region: TraeRegion, ownPath: string): TraeCredentialStore {
  return new TraeCredentialStore({
    region,
    ownPath,
    // The CLI never refreshes: `status`, `doctor` and `logout` only read or
    // delete, and `login` writes through `importWebCredential`. A refresh here
    // would be a surprise network call in a command the user expects to be
    // read-only.
    refresh: async () => {
      throw new Error('the CLI does not refresh credentials')
    },
  })
}

function parseFlags(args: readonly string[]): CliFlags {
  let region: TraeRegion = 'cn'
  let noBrowser = false
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === undefined) continue
    if (arg === '--no-browser') {
      noBrowser = true
      continue
    }
    if (arg === '--region') {
      const value = args[index + 1]
      if (value !== 'cn') {
        throw new UsageError(`--region 只接受 cn，收到：${value ?? '(空)'}`)
      }
      region = value
      index += 1
      continue
    }
    throw new UsageError(`无法识别的参数：${arg}`)
  }
  return { region, noBrowser }
}

function sourceLabel(source: string): string {
  if (source === 'web') return '网页登录'
  if (source === 'cli') return '命令行导入'
  return '桌面端'
}

function expiryText(expiresAtMs: number | undefined): string {
  if (expiresAtMs === undefined) return '有效期未知'
  if (expiresAtMs <= Date.now()) return '已过期'
  return `有效到 ${new Date(expiresAtMs).toISOString()}`
}

function phaseText(phase: string): string {
  if (phase === 'expired') return '授权链接过期了'
  if (phase === 'cancelled') return '登录被取消'
  return '未知原因'
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** The real terminal, used by the binary entry. */
export const terminalIo: TraeCliIo = {
  out: (line) => {
    process.stdout.write(`${line}\n`)
  },
  err: (line) => {
    process.stderr.write(`${line}\n`)
  },
  readLine: (signal) => readTerminalLine(signal),
  openBrowser: (url) => openBrowserUrl(url),
}

/** One line from stdin, or `null` at EOF. */
async function readTerminalLine(signal?: AbortSignal): Promise<string | null> {
  if (process.stdin.isTTY === false && process.stdin.readableEnded) return null
  const reader = createInterface({ input: process.stdin, crlfDelay: Infinity })
  try {
    const abort = new Promise<null>((resolve) => {
      signal?.addEventListener('abort', () => {
        resolve(null)
      }, { once: true })
    })
    const line = new Promise<string | null>((resolve) => {
      reader.once('line', (text) => {
        resolve(text)
      })
      reader.once('close', () => {
        resolve(null)
      })
    })
    return await Promise.race([line, abort])
  } finally {
    reader.close()
  }
}

/**
 * The process entry.
 *
 * The guard keeps the module importable: the tests import `runTraeConnect`
 * from this file, and importing it must not read stdin.
 */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const code = await runTraeConnect(argv, terminalIo, {})
  return code
}

const invokedDirectly = ((): boolean => {
  try {
    const entry = process.argv[1]
    if (entry === undefined) return false
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()

if (invokedDirectly) {
  process.exitCode = await main()
}
