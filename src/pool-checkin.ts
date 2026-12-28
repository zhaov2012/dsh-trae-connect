/**
 * The pool's check-in measurement cache, and what a failed read does to it.
 *
 * Extracted from the Host on purpose. The rules that decide whether a row may
 * still claim, and whether the card may repeat a figure it measured earlier,
 * used to live inside `index.ts`'s `checkinState()` — where no test could
 * reach them, because every spec stubs `checkinState` at the `TraePoolDeps`
 * boundary and none of them imports the Host. Reverting that catch block to
 * `catch {}` therefore kept the whole suite green, which is how a rule that
 * decides what the card is allowed to SAY shipped without a single assertion
 * behind it.
 *
 * Everything here is pure: the cache is a plain object and the failures are
 * plain values, so the rules can be asserted one by one.
 *
 * @module dsh-trae-connect/pool-checkin
 */

import { isCredentialRejected } from './failure.ts'
import { safeMessage, type TraePoolCheckinState } from './web-status.ts'

/**
 * One cached measurement of one account's check-in state.
 *
 * `atMs` is what makes the cache a cache and not a ledger: the card's fast
 * first paint reads it, and a measurement older than the cache window is
 * dropped rather than replayed (a check-in is a fact about a DAY, and a
 * yesterday's 「已签到」 is not today's).
 */
export interface PoolCheckinCacheEntry {
  state: TraePoolCheckinState
  atMs: number
}

/** The cache, keyed by account id. */
export type PoolCheckinCache = Record<string, PoolCheckinCacheEntry>

/**
 * What a failed read leaves on the row.
 *
 * `measured` is the figure the card may still show: the CACHED one, kept
 * across a transient failure, and absent once the credential itself died.
 */
export interface PoolCheckinFailure {
  /** The read failed; this is why the row has no fresh figure. */
  error: string
  /** The credential was refused upstream: only a new sign-in can fix this. */
  signInRequired: boolean
  /** The last figure measured for this account, when it is still true. */
  measured: TraePoolCheckinState | undefined
}

/**
 * Record a successful measurement.
 *
 * Every successful read is also the cache's copy of the same figure — the
 * fast first paint reads the cache, and re-measuring what was measured
 * minutes ago buys nothing (a check-in happens at most once per device per
 * day).
 */
export function recordPoolCheckinSuccess(
  cache: PoolCheckinCache,
  accountId: string,
  measured: TraePoolCheckinState,
  atMs: number,
): void {
  cache[accountId] = { state: measured, atMs }
}

/**
 * Record a FAILED read, and say what the row may show.
 *
 * The two failures are not the same event, and they do not have the same
 * consequence:
 *
 *  - **the credential was refused** (401/403, or the store's own wording for a
 *    dead refresh token). The cached measurement is DROPPED: it said 「已签到」
 *    for an account the upstream now refuses, and the card would repeat that
 *    lie on every reload. The row says 「需重新登录」 instead, because that is
 *    the only thing the user can do about it.
 *  - **the read merely failed** (a 500, a timeout, a dropped connection). The
 *    cached measurement is KEPT. A check-in is a fact about the DAY: it does
 *    not stop being true because one read failed, and throwing it away would
 *    turn a healthy account into 「读取失败」 until the next successful read.
 *    The failure is still reported, so the card can say why the figure is old
 *    — but the figure is what it knows, and it is not a lie.
 */
export function recordPoolCheckinFailure(
  cache: PoolCheckinCache,
  accountId: string,
  error: unknown,
): PoolCheckinFailure {
  const signInRequired = isCredentialRejected(error)
  if (signInRequired) delete cache[accountId]
  return {
    error: safeMessage(error),
    signInRequired,
    measured: signInRequired ? undefined : cache[accountId]?.state,
  }
}
