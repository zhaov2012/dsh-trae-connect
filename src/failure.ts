/**
 * Failure classification shared by the Host's HTTP routes.
 *
 * Issue #66: the model-refresh route wrapped EVERY thrown error as HTTP 500.
 * A US credential sent to the Singapore gateway answers `401`, that 401 became
 * `{"error":"SOLO remote models returned HTTP 401"}` under status 500, and the
 * card could only say "HTTP 500" — so a region/routing problem was
 * indistinguishable from a plugin crash, and the user re-signed-in instead of
 * looking at the region.
 *
 * The fix is deliberately narrow: upstream HTTP verdicts and the local
 * "region not served" verdict keep their meaning when they cross the route
 * boundary. Only failures that carry no status of their own stay 500.
 *
 * @module dsh-trae-connect/failure
 */

import { TraeUnsupportedRegionError, TRAE_UNSUPPORTED_REGION_CODE } from './region.ts'

/** Code for an upstream that refused the credential (401 / 403). */
export const TRAE_AUTH_FAILURE_CODE = 'authentication'
/** Code for any other upstream HTTP verdict (4xx/5xx that is not auth). */
export const TRAE_UPSTREAM_FAILURE_CODE = 'upstream'

/**
 * A non-2xx answer from a Trae gateway, carrying the status the gateway
 * actually sent.
 *
 * Plain `Error`s are still allowed everywhere (and stay 500 at the route); this
 * class exists so the paths that DO know an upstream status can pass it on
 * instead of leaving it buried in a message string.
 */
export class TraeHttpError extends Error {
  override name = 'TraeHttpError'
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export interface TraeHttpFailure {
  /** HTTP status this Host answers with. */
  status: number
  /** Machine-readable reason, when one applies. */
  code?: typeof TRAE_AUTH_FAILURE_CODE | typeof TRAE_UNSUPPORTED_REGION_CODE | typeof TRAE_UPSTREAM_FAILURE_CODE
}

/**
 * Map a thrown failure onto the Host's HTTP answer.
 *
 *  - a region this build does not serve → `501` + `unsupported-region`
 *    (the request is well-formed; this build simply has no route for it);
 *  - an upstream 401/403 → the SAME status + `authentication`, so the client
 *    can distinguish "sign in again" from "the plugin broke";
 *  - any other upstream status → passed through verbatim + `upstream`;
 *  - anything else (a programming error, a transport failure) → `500`.
 */
export function httpFailureOf(error: unknown): TraeHttpFailure {
  if (error instanceof TraeUnsupportedRegionError) {
    return { status: 501, code: TRAE_UNSUPPORTED_REGION_CODE }
  }
  if (error instanceof TraeHttpError) {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 502
    if (status === 401 || status === 403) return { status, code: TRAE_AUTH_FAILURE_CODE }
    return { status, code: TRAE_UPSTREAM_FAILURE_CODE }
  }
  return { status: 500 }
}

/**
 * The store's own wording for "this machine has no usable credential left".
 *
 * `refreshNow()` raises it locally when it cannot hand back a working access
 * token: there is nothing to refresh with, or the refresh failed, while the
 * stored access token has expired (`src/auth.ts`). The request that needed the
 * credential is then never put to the upstream — the verdict is reached on
 * this machine, before anything leaves it.
 */
const CREDENTIAL_REJECTED_PATTERN = /access token expired|refresh token is invalid|sign in again/i

/**
 * Whether a failure means the CREDENTIAL was refused, as opposed to the
 * request simply failing.
 *
 * Two shapes count, and both are needed:
 *
 *  - the upstream's verdict — a 401/403 from Trae says the credential it was
 *    given was refused (`src/usage.ts` raises `TraeHttpError` on every non-OK
 *    answer). This is the common path: a stale credential survived the
 *    refresh, went out anyway, and came back refused;
 *  - the store's own verdict — the wording above, raised when this machine has
 *    no usable credential left, so the request never reached the upstream.
 *
 * A 5xx or a network failure is deliberately NOT one of them: a refused
 * credential and a temporarily failing upstream are different situations, and
 * telling the user to sign in again for the second sends them to a login that
 * changes nothing. The upstream's HTTP messages are a fixed format
 * ("Trae usage endpoint … returned HTTP 500"), so they never read as the
 * store's wording — the two verdicts cannot be confused.
 */
export function isCredentialRejected(error: unknown): boolean {
  if (error instanceof TraeHttpError && (error.status === 401 || error.status === 403)) return true
  if (error instanceof Error && CREDENTIAL_REJECTED_PATTERN.test(error.message)) return true
  return false
}
