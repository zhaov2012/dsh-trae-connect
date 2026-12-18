import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runTraeConnect, type TraeCliIo } from '../src/cli.ts'
import type { TraeCredential } from '../src/auth.ts'

/**
 * The command line front end of the browser login.
 *
 * The properties worth pinning here:
 *  - the CLI finishes a login WITHOUT a browser of its own: the user opens the
 *    authorization URL wherever they like and pastes the redirect URL back, so
 *    a headless box or an SSH session can still sign in;
 *  - what it writes is the SAME file the panel reads, so a credential minted
 *    here is picked up by the panel, the check-in and the chat;
 *  - what it PRINTS is safe to paste into a public issue: account names,
 *    account ids and tokens are described by shape, never by value.
 */

const disposals: (() => void)[] = []

afterEach(() => {
  while (disposals.length > 0) disposals.pop()?.()
})

interface Fixture {
  ownPath: string
  identityPath: string
  io: TraeCliIo
  out: string[]
  err: string[]
  opened: string[]
  options: {
    ownPath: string
    identityPath: string
    exchange: () => Promise<{
      accessToken: string
      refreshToken: string
      expiresAtMs: number
      refreshExpiresAtMs: number
    }>
    userInfo: () => Promise<{ userId: string, accountName: string, region: string }>
    listen: () => Promise<number>
  }
}

/**
 * A CLI wired to throwaway files and a fake service.
 *
 * The exchange and the user-info call are the two network steps of the login;
 * both are stubbed so the test never touches the service. The `listen` stub
 * hands out a port WITHOUT binding it, which is what makes the pasted-URL path
 * the only way in — exactly the path a machine with no free loopback port has.
 */
async function fixture(over: { lines?: string[], exchangeFails?: boolean } = {}): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-trae-cli-'))
  disposals.push(() => { void rm(dir, { recursive: true, force: true }) })
  const out: string[] = []
  const err: string[] = []
  const opened: string[] = []
  const lines = [...(over.lines ?? [])]
  const io: TraeCliIo = {
    out: line => { out.push(line) },
    err: line => { err.push(line) },
    readLine: async () => lines.shift() ?? null,
    openBrowser: url => { opened.push(url); return true },
  }
  return {
    ownPath: join(dir, '.trae-auth.cn.json'),
    identityPath: join(dir, '.trae-web-identity.json'),
    io,
    out,
    err,
    opened,
    options: {
      ownPath: join(dir, '.trae-auth.cn.json'),
      identityPath: join(dir, '.trae-web-identity.json'),
      exchange: async () => {
        if (over.exchangeFails === true) throw new Error('exchange refused')
        return {
          accessToken: 'tok-web',
          refreshToken: 'rt-web',
          expiresAtMs: 1_893_456_000_000,
          refreshExpiresAtMs: 1_893_456_000_000,
        }
      },
      userInfo: async () => ({ userId: 'user-web', accountName: 'demo-web', region: 'CN' }),
      listen: async () => 59_932,
    },
  }
}

/** The callback URL a browser would come back to, carrying an auth code. */
function callbackWith(code: string): string {
  return `http://127.0.0.1:1/authorize?authCodeInfo=${encodeURIComponent(JSON.stringify({ AuthCode: code }))}`
}

async function login(f: Fixture): Promise<number> {
  return await runTraeConnect(['login'], f.io, f.options)
}

describe('dsh-trae-connect — the commands', () => {
  it('prints the usage for help and for no command at all', async () => {
    const f = await fixture()
    expect(await runTraeConnect(['help'], f.io, f.options)).toBe(0)
    expect(f.out.join('\n')).toContain('dsh-trae-connect login')
    f.out.length = 0
    expect(await runTraeConnect([], f.io, f.options)).toBe(0)
    expect(f.out.join('\n')).toContain('dsh-trae-connect login')
  })

  it('refuses an unknown command with the usage exit code', async () => {
    const f = await fixture()
    expect(await runTraeConnect(['wat'], f.io, f.options)).toBe(2)
    expect(f.err.join('\n')).toContain('wat')
  })
})

describe('dsh-trae-connect login', () => {
  it('completes the login from a pasted callback URL', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await login(f)).toBe(0)
    expect(f.out.join('\n')).toContain('登录成功')
  })

  it('files the credential where the panel reads it', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await login(f)).toBe(0)
    const stored = JSON.parse(await readFile(f.ownPath, 'utf8')) as { version: number, credentials: TraeCredential[] }
    expect(stored.version).toBe(2)
    expect(stored.credentials).toHaveLength(1)
    // Filed as a WEB credential: it belongs to the plugin's own device
    // identity, which is what tells the refresh which key to sign with.
    expect(stored.credentials[0]).toMatchObject({ source: 'web', userId: 'user-web', edition: 'cn' })
  })

  it('keeps the browser closed when it is told to', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await runTraeConnect(['login', '--no-browser'], f.io, f.options)).toBe(0)
    expect(f.opened).toHaveLength(0)
    // The authorization URL is printed either way — that is what the user
    // opens by hand.
    expect(f.out.join('\n')).toContain('https://www.trae.cn')
  })

  it('reports a failed login with a non-zero exit code', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')], exchangeFails: true })
    expect(await login(f)).toBe(1)
    expect(f.err.join('\n')).toContain('exchange refused')
  })
})

describe('dsh-trae-connect status', () => {
  it('says so when nothing is signed in', async () => {
    const f = await fixture()
    expect(await runTraeConnect(['status'], f.io, f.options)).toBe(0)
    expect(f.out.join('\n')).toContain('没有已登录的账号')
  })

  it('lists the accounts without naming them', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await login(f)).toBe(0)
    f.out.length = 0
    expect(await runTraeConnect(['status'], f.io, f.options)).toBe(0)
    const text = f.out.join('\n')
    expect(text).toContain('网页登录')
    // The report is meant to be pasted into a public issue, so nothing that
    // identifies the account or the token may appear in it.
    expect(text).not.toContain('demo-web')
    expect(text).not.toContain('tok-web')
    expect(text).not.toContain('user-web')
  })
})

describe('dsh-trae-connect doctor', () => {
  it('passes on a machine that holds a web credential and its identity', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await login(f)).toBe(0)
    f.out.length = 0
    expect(await runTraeConnect(['doctor'], f.io, f.options)).toBe(0)
    expect(f.out.join('\n')).toContain('网页凭据')
  })

  it('fails when a web credential has no identity to refresh with', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await login(f)).toBe(0)
    // The identity IS the credential's device: without it the refresh is
    // refused with `20403 Token device not match`, so this is a real fault
    // and not a warning.
    await rm(f.identityPath)
    f.out.length = 0
    expect(await runTraeConnect(['doctor'], f.io, f.options)).toBe(1)
    expect(f.out.join('\n')).toContain('网页凭据')
  })
})

describe('dsh-trae-connect logout', () => {
  it('removes the plugin own copy', async () => {
    const f = await fixture({ lines: [callbackWith('code-123')] })
    expect(await login(f)).toBe(0)
    expect(await runTraeConnect(['logout'], f.io, f.options)).toBe(0)
    await expect(readFile(f.ownPath, 'utf8')).rejects.toThrow()
  })
})
