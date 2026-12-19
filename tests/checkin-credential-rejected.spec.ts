/**
 * A rejected credential must not look like a checked-in account.
 *
 * WHY THIS FILE EXISTS: the daily check-in column used to lie. `checkinState()`
 * swallowed every failed read with an empty `catch {}` ("an unreadable row
 * simply carries no check-in figure"), so the CACHED measurement survived and
 * the row kept showing 已签到 for an account the upstream answers 401 to — and
 * because the stale cache entry was never deleted, the fast first paint
 * repeated the lie on the next load. The row then offered a greyed-out 签到
 * button that never explained why.
 *
 * The fix gives the failure a voice: the row carries the reason it could not be
 * read, and says plainly that the credential was rejected upstream so the user
 * knows to sign in again. What these tests pin is the BOUNDARY of that voice:
 *
 *  1. only an upstream 401/403, or the store's own "no valid refresh token"
 *     verdict, counts as a rejected credential. A 500 or a network failure is a
 *     transient fault, and telling the user to sign in again would send them
 *     down the wrong road;
 *  2. an unreadable check-in leaves the figure ABSENT, never `false`: "could
 *     not read" and "not checked in" are different claims, and only one of them
 *     is the user's fault;
 *  3. one dead account must not blank the column for the others.
 *
 * Every identifier here is fake: the repo's privacy guard (`tests/privacy.spec.ts`)
 * scans the whole tree, so no real account, id or token may appear in a fixture.
 */
import { describe, expect, it, vi } from 'vitest'
import { isCredentialRejected, TraeHttpError } from '../src/failure.ts'
import type { TraeCredential } from '../src/auth.ts'
import type { TraePanel } from '../src/region.ts'
import type { TraePoolDeps, TraeUsageRouteOptions } from '../src/web-status.ts'
import { traeWebUsage } from '../src/web-status.ts'

const expiresAtMs = Date.now() + 60_000
const credential: TraeCredential = {
  accessToken: 'fake-access-token',
  userId: 'demo-user',
  accountName: 'demo-user',
  host: 'https://api.trae.cn',
  expiresAtMs,
  edition: 'solo',
  source: 'desktop',
}

/** The store double: a signed-in machine with one account on file. */
function storeSpies() {
  return {
    async accounts() {
      return [{ id: 'acct-1', accountName: 'demo-user', edition: 'solo' as const, enterprise: false, region: 'cn' as const, source: 'desktop' as const, tokenExpiresAtMs: expiresAtMs, selected: true }]
    },
    async status() { return { state: 'signed-in' as const, edition: 'solo' as const, expiresAtMs, source: 'desktop' as const } },
    async current() { return credential },
    async resolve() { return credential },
  }
}

/** The client double: the bound account's own reads, which answer here. */
function clientSpies() {
  return {
    snapshot: vi.fn(async () => ({ summary: { totalAmount: 20, consumedAmount: 0 }, packs: [] })),
    checkinStatus: vi.fn(async () => ({ checkedIn: true, didCheckedIn: false, enabled: true })),
    payStatus: vi.fn(async () => ({ plan: 'pro' })),
  }
}

/**
 * A pool bag whose check-in read answers whatever the case needs.
 *
 * The bag is what the Host hands the card, so a rejected credential has to
 * survive the trip as DATA (a reason plus a flag) — the card cannot see the
 * thrown error, only what the Host recorded about it.
 */
function poolSpies(checkin: Record<string, unknown>, ids: readonly string[] = ['acct-1']): TraePoolDeps {
  return {
    preferences: () => ({ enabled: true, memberAccountIds: [...ids] }),
    members: async () => ids.map(id => ({ account: { id, accountName: 'demo-user' } })),
    otherAccounts: async () => [],
    memberNames: async () => Object.fromEntries(ids.map(id => [id, 'demo-user'])),
    checkinState: async () => checkin as never,
    catalog: () => [],
  } as unknown as TraePoolDeps
}

/** Route options around the doubles. */
function deps(pool: TraePoolDeps): TraeUsageRouteOptions {
  const store = storeSpies()
  const client = clientSpies()
  return {
    store: () => store as unknown as ReturnType<TraeUsageRouteOptions['store']>,
    client: () => client as unknown as ReturnType<TraeUsageRouteOptions['client']>,
    displayModels: (_panel: TraePanel) => [],
    enabledModelIds: (_panel: TraePanel) => [],
    regionEnabled: () => true,
    pool,
  }
}

/** The pool rows of a full usage document. */
async function rowsOf(pool: TraePoolDeps) {
  const doc = await traeWebUsage(deps(pool), 'cn', { detail: 'full' })
  if (doc.status !== 'signed-in') throw new Error('expected a signed-in document')
  if (doc.pool === undefined) throw new Error('expected a pool section')
  return doc.pool.accounts
}

describe('what counts as a rejected credential', () => {
  it('takes the upstream verdict for it', () => {
    // The upstream's own 401/403 IS the credential being refused — nothing
    // else about the request was wrong.
    expect(isCredentialRejected(new TraeHttpError(401, 'x'))).toBe(true)
    expect(isCredentialRejected(new TraeHttpError(403, 'x'))).toBe(true)
  })

  it('does not take a server fault for one', () => {
    // A 500 says the upstream broke, not that the credential died. Telling the
    // user to sign in again here would send them to a login that changes
    // nothing.
    expect(isCredentialRejected(new TraeHttpError(500, 'x'))).toBe(false)
    expect(isCredentialRejected(new TraeHttpError(404, 'x'))).toBe(false)
  })

  it('takes the store\'s own "no valid refresh token" verdict for it', () => {
    // The refresh failed and the access token is spent: the credential is dead
    // even though the upstream was never asked.
    expect(isCredentialRejected(new Error('trae: access token expired and no valid refresh token is available; sign in again in Trae'))).toBe(true)
    expect(isCredentialRejected(new Error('trae: token refresh failed and access token is expired (upstream said no); sign in again in Trae'))).toBe(true)
  })

  it('leaves a transport failure alone', () => {
    expect(isCredentialRejected(new Error('network down'))).toBe(false)
    expect(isCredentialRejected('plain string')).toBe(false)
    expect(isCredentialRejected(undefined)).toBe(false)
  })
})

describe('the check-in column of a pool row', () => {
  it('says the credential was rejected instead of claiming a check-in', async () => {
    const rows = await rowsOf(poolSpies({
      'acct-1': {
        error: 'Trae usage endpoint /trae/api/v2/ug/checkin_credits/status returned HTTP 401',
        signInRequired: true,
      },
    }))
    const row = rows[0]
    expect(row?.signInRequired).toBe(true)
    expect(row?.checkinError).toContain('HTTP 401')
    // ABSENT, not `false`: the figure could not be read, and "not checked in"
    // would be a claim about the day that nobody verified.
    expect(row?.checkedInToday).toBeUndefined()
    expect('checkedInToday' in (row ?? {})).toBe(false)
  })

  it('does not blank the other accounts when one credential died', async () => {
    const rows = await rowsOf(poolSpies({
      'acct-1': { error: 'Trae usage endpoint /trae/api/v2/ug/checkin_credits/status returned HTTP 401', signInRequired: true },
      'acct-2': { checkedIn: true },
    }, ['acct-1', 'acct-2']))
    const dead = rows.find(row => row.accountId === 'acct-1')
    const alive = rows.find(row => row.accountId === 'acct-2')
    expect(dead?.signInRequired).toBe(true)
    expect(dead?.checkedInToday).toBeUndefined()
    expect(alive?.checkedInToday).toBe(true)
  })

  it('keeps a failed read that is NOT a rejection from claiming a sign-in', async () => {
    // A 500 is a transient fault: the row says it could not be read, but it
    // must not tell the user to sign in again.
    const rows = await rowsOf(poolSpies({
      'acct-1': { error: 'Trae usage endpoint /trae/api/v2/ug/checkin_credits/status returned HTTP 500' },
    }))
    const row = rows[0]
    expect(row?.checkinError).toContain('HTTP 500')
    expect(row?.signInRequired).toBeUndefined()
    expect(row?.checkedInToday).toBeUndefined()
  })
})
