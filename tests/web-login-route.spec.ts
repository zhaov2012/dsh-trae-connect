import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { TRAE_WEB_LOGIN_PATH } from '../src/status-paths.ts'
import type { TraeUsageRouteOptions } from '../src/web-status.ts'
import { TraeWebLoginManager } from '../src/web-login.ts'
import type { TraeCredential } from '../src/auth.ts'

/**
 * The browser-login route, at the HTTP boundary.
 *
 * The properties worth pinning at THIS level rather than in web-login.spec.ts:
 *  - the route can start an attempt WITHOUT opening a browser, so a headless
 *    machine can still sign in;
 *  - a pasted callback URL reaches the manager and completes the attempt;
 *  - a foreign origin, an unknown attempt and a missing URL are refused with
 *    the meaning they actually have, not with a blanket 500;
 *  - a panel that has no browser login says so, instead of starting an attempt
 *    whose credential it could not serve.
 */

/** A request whose body is the JSON of `value`, as node's IncomingMessage streams it. */
function request(method: string, url: string, value?: unknown, headers: Record<string, string> = {}): {
  method: string
  url: string
  headers: Record<string, string>
  [Symbol.asyncIterator]: () => AsyncIterator<Buffer>
} {
  const chunks = value === undefined ? [] : [Buffer.from(JSON.stringify(value), 'utf8')]
  let index = 0
  return {
    method,
    url,
    headers,
    [Symbol.asyncIterator]: (): AsyncIterator<Buffer> => ({
      async next(): Promise<IteratorResult<Buffer>> {
        return index < chunks.length ? { done: false, value: chunks[index++] as Buffer } : { done: true, value: undefined }
      },
    }),
  }
}

/** Response recorder: json() only needs writeHead + end. */
function response(): {
  res: { writeHead: (status: number, headers?: Record<string, string>) => void, end: (payload?: string) => void }
  status: () => number
  body: () => unknown
} {
  let statusCode = 0
  let payload = ''
  return {
    res: {
      writeHead: (status: number) => { statusCode = status },
      end: (body?: string) => { payload = body ?? '' },
    },
    status: () => statusCode,
    body: () => JSON.parse(payload),
  }
}

interface Harness {
  handler: (req: unknown, res: unknown) => Promise<void>
  imported: TraeCredential[]
  opened: string[]
}

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

async function mount(options: { withManager?: boolean } = {}): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-trae-web-route-'))
  const imported: TraeCredential[] = []
  const opened: string[] = []
  const manager = new TraeWebLoginManager({
    identityPath: join(dir, '.trae-web-identity.json'),
    importCredential: async credential => { imported.push(credential) },
    exchange: async () => ({ accessToken: 'tok-web', refreshToken: 'rt-web', expiresAtMs: 1_893_456_000_000 }),
    userInfo: async () => ({ userId: 'user-web', accountName: 'demo-web', region: 'CN' }),
    openBrowser: url => { opened.push(url) },
  })
  const deps = {
    store: () => ({}),
    client: () => ({ snapshot: async () => ({ workAvailable: 0, generalAvailable: 0 }) }),
    displayModels: () => [],
    enabledModelIds: () => [],
    regionEnabled: () => true,
    webLogin: () => options.withManager === false ? undefined : manager,
  } as unknown as TraeUsageRouteOptions

  let captured: { path: string, handler: (req: unknown, res: unknown) => Promise<void> } | undefined
  const FakeWebServer = {
    name: 'webServer',
    inject: [] as const,
    apply(ctx: Context) {
      ctx.provide('webServer', {
        register: (entry: { path: string, handler: (req: unknown, res: unknown) => Promise<void> }) => {
          if (entry.path === TRAE_WEB_LOGIN_PATH) captured = entry
          return () => {}
        },
      })
    },
  }
  const ctx = new Context()
  await ctx.plugin(FakeWebServer)
  const { registerTraeUsageRoute } = await import('../src/web-status.ts')
  registerTraeUsageRoute(ctx, deps)
  await ctx.fiber.dispose()
  if (captured === undefined) throw new Error('web-login route was not registered')
  cleanups.push(() => {
    manager.dispose()
    void rm(dir, { recursive: true, force: true })
  })
  return { handler: captured.handler, imported, opened }
}

/** The callback URL a browser would come back to, carrying an auth code. */
function callbackWith(code: string): string {
  return `http://127.0.0.1:1/authorize?authCodeInfo=${encodeURIComponent(JSON.stringify({ AuthCode: code }))}`
}

describe('web-login route', () => {
  it('starts an attempt and answers with the URL to open', async () => {
    const harness = await mount()
    const { res, status, body } = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, {}), res)
    expect(status()).toBe(200)
    const payload = body() as { sessionId: string, authUrl: string, callbackUrl: string }
    expect(payload.sessionId).not.toBe('')
    expect(payload.authUrl).toContain('https://www.trae.cn/authorization?')
    expect(payload.callbackUrl).toContain('127.0.0.1')
  })

  it('starts an attempt without opening a browser when the body asks for it', async () => {
    // A headless box has no browser to open; the URL is still the whole point.
    const harness = await mount()
    const { res, status, body } = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, { open: false }), res)
    expect(status()).toBe(200)
    expect((body() as { authUrl: string }).authUrl).toContain('authorization?')
    expect(harness.opened).toHaveLength(0)
  })

  it('reads an attempt back while the user signs in', async () => {
    const harness = await mount()
    const started = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, { open: false }), started.res)
    const sessionId = (started.body() as { sessionId: string }).sessionId
    const { res, status, body } = response()
    await harness.handler(request('GET', `${TRAE_WEB_LOGIN_PATH}?region=cn&sessionId=${sessionId}`), res)
    expect(status()).toBe(200)
    expect(body()).toMatchObject({ sessionId, phase: 'pending' })
  })

  it('completes an attempt from a pasted callback URL', async () => {
    const harness = await mount()
    const started = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, { open: false }), started.res)
    const sessionId = (started.body() as { sessionId: string }).sessionId
    const { res, status, body } = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, {
      action: 'callback', sessionId, callbackUrl: callbackWith('code-123'),
    }), res)
    expect(status()).toBe(200)
    expect(body()).toMatchObject({ sessionId, phase: 'signed-in' })
    expect(harness.imported).toHaveLength(1)
    expect(harness.imported[0]).toMatchObject({ source: 'web', userId: 'user-web' })
  })

  it('cancels an attempt', async () => {
    const harness = await mount()
    const started = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, { open: false }), started.res)
    const sessionId = (started.body() as { sessionId: string }).sessionId
    const { res, status, body } = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn&action=cancel&sessionId=${sessionId}`, {}), res)
    expect(status()).toBe(200)
    expect(body()).toMatchObject({ cancelled: true })
  })

  it('answers 404 for an attempt it does not know', async () => {
    const harness = await mount()
    const read = response()
    await harness.handler(request('GET', `${TRAE_WEB_LOGIN_PATH}?region=cn&sessionId=nope`), read.res)
    expect(read.status()).toBe(404)

    const callback = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, {
      action: 'callback', sessionId: 'nope', callbackUrl: callbackWith('code-123'),
    }), callback.res)
    expect(callback.status()).toBe(404)
  })

  it('answers 400 when the pasted URL is missing', async () => {
    const harness = await mount()
    const started = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, { open: false }), started.res)
    const sessionId = (started.body() as { sessionId: string }).sessionId
    const { res, status } = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, { action: 'callback', sessionId }), res)
    expect(status()).toBe(400)
  })

  it('answers 409 for a panel that has no browser login', async () => {
    // The enterprise panel bills tenant accounts only: a browser login there
    // would produce a credential the panel refuses to serve.
    const harness = await mount({ withManager: false })
    const { res, status } = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, {}), res)
    expect(status()).toBe(409)
  })

  it('refuses a foreign origin and a non-POST', async () => {
    const harness = await mount()
    const foreign = response()
    await harness.handler(request('POST', `${TRAE_WEB_LOGIN_PATH}?region=cn`, {}, { origin: 'https://example.com' }), foreign.res)
    expect(foreign.status()).toBe(403)

    const wrongMethod = response()
    await harness.handler(request('DELETE', `${TRAE_WEB_LOGIN_PATH}?region=cn`), wrongMethod.res)
    expect(wrongMethod.status()).toBe(405)
  })
})
