import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  callbackSearchOf,
  TraeWebLoginManager,
  TRAE_WEB_MANUAL_CALLBACK_PORT,
} from '../src/web-login.ts'
import type { TraeCredential } from '../src/auth.ts'

/**
 * The browser login, at the manager's level.
 *
 * The properties worth pinning here:
 *  - the attempt CAN be completed without a browser at all: the user opens the
 *    authorization URL wherever they like and pastes the redirect URL back, so
 *    a headless box or an SSH session can still sign in;
 *  - a pasted URL is accepted in every shape a human would paste it;
 *  - the attempt the callback belongs to is the one that is completed — the
 *    PKCE verifier and the device identity of THAT attempt are used;
 *  - a machine where NO loopback port can be bound still gets a usable
 *    authorization URL, because the manual path does not need a server.
 */

interface Harness {
  manager: TraeWebLoginManager
  imported: TraeCredential[]
  exchanged: { authCode: string, codeVerifier: string, deviceId: string }[]
  opened: string[]
  listenCalls: () => number
  identityPath: string
}

const disposals: (() => void)[] = []

afterEach(() => {
  while (disposals.length > 0) disposals.pop()?.()
})

async function harness(over: { listen?: () => Promise<number> } = {}): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-trae-web-login-'))
  const identityPath = join(dir, '.trae-web-identity.json')
  const imported: TraeCredential[] = []
  const exchanged: { authCode: string, codeVerifier: string, deviceId: string }[] = []
  const opened: string[] = []
  let listenCalls = 0
  const manager = new TraeWebLoginManager({
    identityPath,
    importCredential: async credential => { imported.push(credential) },
    exchange: async input => {
      exchanged.push({ authCode: input.authCode, codeVerifier: input.codeVerifier, deviceId: input.identity.deviceId })
      return {
        accessToken: 'tok-web',
        refreshToken: 'rt-web',
        expiresAtMs: 1_893_456_000_000,
        refreshExpiresAtMs: 1_893_456_000_000,
      }
    },
    userInfo: async () => ({ userId: 'user-web', accountName: 'demo-web', region: 'CN' }),
    openBrowser: url => { opened.push(url) },
    ...over.listen === undefined ? {} : { listen: async () => { listenCalls += 1; return over.listen!() } },
  })
  disposals.push(() => {
    manager.dispose()
    void rm(dir, { recursive: true, force: true })
  })
  return { manager, imported, exchanged, opened, listenCalls: () => listenCalls, identityPath }
}

/** The callback URL a browser would come back to, carrying an auth code. */
function callbackWith(code: string): string {
  return `http://127.0.0.1:1/authorize?authCodeInfo=${encodeURIComponent(JSON.stringify({ AuthCode: code }))}`
}

describe('browser login — the callback URL the user pastes', () => {
  it('reads a query out of every shape a human would paste', () => {
    // A whole URL, the query alone, and a bare `code=…` — all three appear in
    // practice, and refusing one of them sends the user round the loop for
    // nothing.
    expect(callbackSearchOf('http://127.0.0.1:5/authorize?code=abc')).toBe('code=abc')
    expect(callbackSearchOf('?code=abc&state=1')).toBe('code=abc&state=1')
    expect(callbackSearchOf('code=abc')).toBe('code=abc')
    expect(callbackSearchOf('   ')).toBe('')
    expect(callbackSearchOf('not a url')).toBe('')
  })

  it('completes the login from a pasted URL and stores the credential', async () => {
    const h = await harness()
    const start = await h.manager.start({ open: false })
    const status = await h.manager.submitCallback(start.sessionId, callbackWith('code-123'))
    expect(status?.phase).toBe('signed-in')
    expect(h.exchanged.map(entry => entry.authCode)).toEqual(['code-123'])
    expect(h.imported).toHaveLength(1)
    // The credential is filed as a WEB one: it belongs to the plugin's own
    // device identity, which is what tells the refresh which key to sign with.
    expect(h.imported[0]).toMatchObject({ source: 'web', userId: 'user-web', edition: 'cn', accountName: 'demo-web' })
  })

  it('exchanges with the attempt it belongs to, not with a fresh one', async () => {
    const h = await harness()
    const start = await h.manager.start({ open: false })
    await h.manager.submitCallback(start.sessionId, callbackWith('code-123'))
    const identity = JSON.parse(await readFile(h.identityPath, 'utf8')) as { deviceId: string }
    expect(h.exchanged[0]?.deviceId).toBe(identity.deviceId)
    expect(h.exchanged[0]?.codeVerifier).not.toBe('')
  })

  it('fails the attempt when the pasted URL carries no auth code', async () => {
    const h = await harness()
    const start = await h.manager.start({ open: false })
    const status = await h.manager.submitCallback(start.sessionId, 'http://127.0.0.1:1/authorize?error_code=4001&error_msg=denied')
    expect(status?.phase).toBe('failed')
    expect(status?.error).toContain('4001')
    // A refused authorization must not reach the token exchange.
    expect(h.exchanged).toHaveLength(0)
    expect(h.imported).toHaveLength(0)
  })

  it('answers nothing for an attempt it does not know', async () => {
    const h = await harness()
    expect(await h.manager.submitCallback('no-such-attempt', callbackWith('code-123'))).toBeUndefined()
  })

  it('does not exchange twice for an attempt that already finished', async () => {
    const h = await harness()
    const start = await h.manager.start({ open: false })
    await h.manager.submitCallback(start.sessionId, callbackWith('code-123'))
    const again = await h.manager.submitCallback(start.sessionId, callbackWith('code-456'))
    expect(again?.phase).toBe('signed-in')
    expect(h.exchanged).toHaveLength(1)
    expect(h.imported).toHaveLength(1)
  })

  it('refuses a second completion after a failed one', async () => {
    const h = await harness()
    const start = await h.manager.start({ open: false })
    await h.manager.submitCallback(start.sessionId, 'http://127.0.0.1:1/authorize?error_code=4001')
    const again = await h.manager.submitCallback(start.sessionId, callbackWith('code-456'))
    expect(again?.phase).toBe('failed')
    expect(h.exchanged).toHaveLength(0)
  })
})

describe('browser login — opening the attempt', () => {
  it('opens the browser by default', async () => {
    const h = await harness()
    const start = await h.manager.start()
    expect(h.opened).toEqual([start.authUrl])
  })

  it('keeps the browser closed when the caller asks for it', async () => {
    // A headless box or an SSH session has no browser to open, but the URL is
    // still the whole point of the attempt.
    const h = await harness()
    const start = await h.manager.start({ open: false })
    expect(h.opened).toHaveLength(0)
    expect(start.authUrl).toContain('https://www.trae.cn/authorization?')
    expect(start.authUrl).toContain('code_challenge=')
    expect(start.callbackUrl).toContain('127.0.0.1')
  })

  it('still signs in through the loopback callback', async () => {
    // The original path has to keep working: the browser comes back to the
    // server the manager bound, and the login completes without the user
    // pasting anything.
    const h = await harness()
    const start = await h.manager.start({ open: false })
    const response = await fetch(`${start.callbackUrl}?authCodeInfo=${encodeURIComponent(JSON.stringify({ AuthCode: 'code-loopback' }))}`)
    expect(response.status).toBe(200)
    expect(h.manager.status(start.sessionId)?.phase).toBe('signed-in')
    expect(h.imported).toHaveLength(1)
  })
})

describe('browser login — a machine with no free port', () => {
  it('keeps the attempt usable when no callback server can be bound', async () => {
    // The port is the only thing that can fail here, and the manual path does
    // not need one — so the attempt must survive the failure instead of dying
    // on a detail the user cannot see.
    const h = await harness({ listen: async () => { throw new Error('EADDRINUSE') } })
    const start = await h.manager.start({ open: false })
    expect(start.callbackUrl).toContain(`127.0.0.1:${TRAE_WEB_MANUAL_CALLBACK_PORT}`)
    expect(decodeURIComponent(start.authUrl)).toContain(`http://127.0.0.1:${TRAE_WEB_MANUAL_CALLBACK_PORT}/authorize`)
    // And the attempt still completes, because the code is pasted back.
    const status = await h.manager.submitCallback(start.sessionId, callbackWith('code-manual'))
    expect(status?.phase).toBe('signed-in')
    expect(h.imported).toHaveLength(1)
  })

  it('tries more than one port before giving up', async () => {
    const h = await harness({ listen: async () => { throw new Error('EADDRINUSE') } })
    await h.manager.start({ open: false })
    // One ask is not a verdict: the OS may hand out the same busy port twice.
    expect(h.listenCalls()).toBeGreaterThan(1)
  })
})
