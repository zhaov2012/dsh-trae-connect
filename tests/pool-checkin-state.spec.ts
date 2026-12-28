/**
 * The rules that decide what the card may SAY about today's check-in.
 *
 * WHY THIS FILE EXISTS: the check-in column lied, and the fix for the lie had
 * no test behind it. `checkinState()` used to swallow every failed read with
 * an empty `catch {}`, so the CACHED 「已签到」 survived a 401 and the card
 * kept repeating it — and when the fix came, it landed in the Host, where no
 * spec could reach it: every check-in spec stubs `checkinState` at the
 * `TraePoolDeps` boundary and none of them imports `src/index.ts`. Reverting
 * the fixed catch block to `catch {}` left the WHOLE suite green.
 *
 * So the rules live in a pure module (`src/pool-checkin.ts`) that can be
 * asserted one by one, and this file pins them:
 *
 *  1. a REFUSED credential drops the cached figure — the old 「已签到」 was a
 *     lie, and the fast first paint must not repeat it;
 *  2. a TRANSIENT failure keeps it — a check-in is a fact about the DAY, and
 *     one 500 must not turn a healthy account into 「读取失败」;
 *  3. one account's failure touches nothing but that account;
 *  4. the Host really routes its cache through these rules (a source-level
 *     guard, because the wiring itself is what regressed).
 *
 * Every identifier here is fake: the repo's privacy guard
 * (`tests/privacy.spec.ts`) scans the whole tree.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TraeHttpError } from '../src/failure.ts'
import { recordPoolCheckinFailure, recordPoolCheckinSuccess, type PoolCheckinCache } from '../src/pool-checkin.ts'

const repoRoot = process.cwd()

/** The Host's check-in measurement block, as source. */
function checkinStateBlock(): string {
  const source = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8')
  const start = source.indexOf('checkinState: async stored => {')
  expect(start).toBeGreaterThan(-1)
  const end = source.indexOf('cachedCheckinState: stored =>', start)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

/**
 * The Host's SHARED check-in measurement, as source.
 *
 * The recording of a success and of a failure moved out of the pool's own
 * block when the roster's per-account read began to share the measurement: it
 * is ONE place now, and both readers go through it.
 */
function sharedMeasurementBlock(): string {
  const source = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8')
  const start = source.indexOf('const checkinStateOfAccount = async (')
  expect(start).toBeGreaterThan(-1)
  const end = source.indexOf('const localAccountIdsOf = async', start)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

/** The Host's roster read (one account's own row), as source. */
function accountStateOfBlock(): string {
  const source = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8')
  const start = source.indexOf('accountStateOf: async (accountId: string) => {')
  expect(start).toBeGreaterThan(-1)
  const end = source.indexOf('claimCheckinOf: async (accountId: string) => {', start)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('the pool check-in cache rules', () => {
  it('remembers a successful measurement', () => {
    const cache: PoolCheckinCache = {}
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: true, deviceCheckedIn: false, enabled: true }, 1_000)

    expect(cache['acct-1']?.state.checkedIn).toBe(true)
    expect(cache['acct-1']?.atMs).toBe(1_000)
  })

  it('replaces the figure when a newer read answers', () => {
    const cache: PoolCheckinCache = {}
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: false }, 1_000)
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: true }, 2_000)

    expect(cache['acct-1']?.state.checkedIn).toBe(true)
    expect(cache['acct-1']?.atMs).toBe(2_000)
  })

  it('drops the cached figure when the credential is refused', () => {
    const cache: PoolCheckinCache = {}
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: true }, 1_000)

    const failure = recordPoolCheckinFailure(cache, 'acct-1', new TraeHttpError(401, 'Trae usage endpoint returned HTTP 401'))

    expect(failure.signInRequired).toBe(true)
    // The cached 「已签到」 was a lie about an account the upstream now refuses.
    expect(cache['acct-1']).toBeUndefined()
    expect(failure.measured).toBeUndefined()
  })

  it('keeps the cached figure when the read merely failed', () => {
    const cache: PoolCheckinCache = {}
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: true }, 1_000)

    const failure = recordPoolCheckinFailure(cache, 'acct-1', new TraeHttpError(500, 'Trae usage endpoint returned HTTP 500'))

    expect(failure.signInRequired).toBe(false)
    // A check-in is a fact about the DAY: one 500 does not un-check it.
    expect(cache['acct-1']?.state.checkedIn).toBe(true)
    expect(failure.measured?.checkedIn).toBe(true)
    expect(failure.error).toContain('500')
  })

  it('treats the store own wording as a refused credential', () => {
    const cache: PoolCheckinCache = {}
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: true }, 1_000)

    const failure = recordPoolCheckinFailure(cache, 'acct-1', new Error('trae: access token expired and no valid refresh token is available; sign in again in Trae'))

    expect(failure.signInRequired).toBe(true)
    expect(cache['acct-1']).toBeUndefined()
  })

  it('leaves the other accounts alone', () => {
    const cache: PoolCheckinCache = {}
    recordPoolCheckinSuccess(cache, 'acct-1', { checkedIn: true }, 1_000)
    recordPoolCheckinSuccess(cache, 'acct-2', { checkedIn: true }, 1_000)

    recordPoolCheckinFailure(cache, 'acct-1', new TraeHttpError(401, 'Trae usage endpoint returned HTTP 401'))

    expect(cache['acct-1']).toBeUndefined()
    expect(cache['acct-2']?.state.checkedIn).toBe(true)
  })

  it('redacts a token out of the reason it reports', () => {
    const cache: PoolCheckinCache = {}
    const failure = recordPoolCheckinFailure(cache, 'acct-1', new Error('upstream said eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123'))

    expect(failure.error).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(failure.error).toContain('[redacted token]')
  })
})

describe('the Host routes its check-in cache through those rules', () => {
  it('uses the shared success rule', () => {
    expect(sharedMeasurementBlock()).toContain('recordPoolCheckinSuccess(')
  })

  it('uses the shared failure rule', () => {
    expect(sharedMeasurementBlock()).toContain('recordPoolCheckinFailure(')
  })

  it('does not swallow a failed read any more', () => {
    // The exact regression: `catch {}` kept the stale figure AND said nothing.
    expect(sharedMeasurementBlock()).not.toContain('catch {}')
  })
})

describe('the pool column and the roster row read ONE fact', () => {
  it('measures the pool column through the shared measurement', () => {
    expect(checkinStateBlock()).toContain('checkinStateOfAccount(')
  })

  it('measures the roster row through the same one', () => {
    // Both readers ask the upstream's `checkin_credits/status`. Two independent
    // reads of one fact are how a row ended up saying 读取失败 next to a live
    // 签到 button — and two independent reads are two upstream bills.
    expect(accountStateOfBlock()).toContain('checkinStateOfAccount(')
  })

  it('covers EVERY account the pool table shows, not only the saved members', () => {
    // The pool table shows the saved members AND the local sign-ins the pool
    // does not save. A row the user may act on but cannot read is the
    // contradiction this column exists to remove, so the coverage follows the
    // STORE rather than the saved list.
    const block = checkinStateBlock()
    expect(block).toContain('localAccountIdsOf(stored)')
    expect(block).not.toContain('poolTargetsOf(')
  })

  it('re-measures the shared cache after a claim', () => {
    // A claim changes the fact the column shows: a stale measurement would
    // replay 未签到 for an account that has just been paid.
    const source = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8')
    const start = source.indexOf('claimCheckinOf: async (accountId: string) => {')
    expect(start).toBeGreaterThan(-1)
    const end = source.indexOf('discoverModels:', start)
    expect(end).toBeGreaterThan(start)
    const block = source.slice(start, end)
    expect(block).toContain('delete checkinStateCache[panel][accountId]')
    expect(block).toContain('recordPoolCheckinSuccess(')
  })
})
