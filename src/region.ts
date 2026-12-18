/**
 * Region model shared by every layer: ONE storage bucket (`cn`) plus the
 * per-region gateway constants.
 *
 * Evidence: docs/INTL_SG_EVIDENCE.md (2026-09-15). The desktop installs of
 * both regions expose the same wire shapes; only the gateways, rosters, and
 * the refresh contract differ. `userRegion.region` ('CN' | 'SG', observed in
 * both cases; the desktop logs also spell it lowercase 'sg') is the
 * authoritative claim, the credential host suffix is the fallback, and the
 * edition label is the last resort.
 *
 * THIS FORK SERVES THE DOMESTIC (CN) SERVICE ONLY. The international
 * (trae.ai / SG) bucket and the enterprise (tenant) pool are gone: they are
 * not probed, not published as a provider, and not offered as a tab. The
 * foreign claims are still RECOGNIZED here — a credential that claims them is
 * refused locally with a clear verdict instead of being shipped to a gateway
 * this build does not own (issue #66) — but they are never served.
 *
 * @module dsh-trae-connect/region
 */

import type { TraeEdition } from './paths.ts'

/**
 * Storage/routing bucket: the CN service.
 *
 * One member on purpose. Every foreign bucket was removed, so the type now
 * says out loud what this build can serve; a foreign region that is still
 * *recognized* is spelled {@link TraeServiceRegion} and refused by
 * {@link assertSupportedRegion}.
 */
export type TraeRegion = 'cn'

/**
 * The service a credential's own claims name.
 *
 * WIDER than {@link TraeRegion} on purpose, and never widened back. `ai` (the
 * international/SG cluster) and `us` (the US cluster, issue #66) are real,
 * distinguishable Trae services, and this build serves NEITHER: it refuses
 * them locally, with an explicit verdict, instead of inheriting the CN
 * routing. A value the type system carries forces every gateway site to say
 * out loud what it does with a region it cannot serve.
 */
export type TraeServiceRegion = 'cn' | 'ai' | 'us'

/**
 * Code the Host reports for a region this build recognises but cannot serve.
 * The card and any external caller can switch on it; the message is only for
 * humans.
 */
export const TRAE_UNSUPPORTED_REGION_CODE = 'unsupported-region'

/** How each foreign cluster is named in the refusal message. */
const UNSUPPORTED_REGION_DETAIL: Readonly<Record<Exclude<TraeServiceRegion, TraeRegion>, string>> = {
  us: 'the United States region (userRegion "US", host *.traeapi.us)',
  ai: 'the international Singapore region (userRegion "SG", host *.trae.ai)',
}

/**
 * Message for a credential this build cannot serve.
 *
 * It ends the re-login loop on purpose: the old wording ("does not support
 * yet… sign in with a CN or Singapore account") read like a temporary gap and
 * invited another sign-in, while the account could never work here.
 */
export function unsupportedRegionMessage(region: Exclude<TraeServiceRegion, TraeRegion>): string {
  return `This Trae account belongs to ${UNSUPPORTED_REGION_DETAIL[region]}, `
    + 'which dsh-trae-connect does not serve: this build speaks to the domestic (CN) service only. '
    + 'Requests are NOT sent to any foreign gateway; sign in with a CN account to use this panel.'
}

/**
 * The generic form of {@link unsupportedRegionMessage}, for callers that only
 * know that SOME foreign region was refused.
 */
export const TRAE_UNSUPPORTED_REGION_MESSAGE = unsupportedRegionMessage('us')

/**
 * A credential that resolved to a region this build does not serve.
 *
 * Thrown BEFORE any request is built, by every client that reads a credential:
 * the failure has to be a local, explicit verdict, not a 401 from the wrong
 * gateway (issue #66: a US token sent to `*.trae.ai` answers 401, which read as
 * "your sign-in expired" and produced an endless re-login loop).
 */
export class TraeUnsupportedRegionError extends Error {
  override name = 'TraeUnsupportedRegionError'
  readonly code = TRAE_UNSUPPORTED_REGION_CODE
  constructor(readonly region: Exclude<TraeServiceRegion, TraeRegion>) {
    super(unsupportedRegionMessage(region))
  }
}

/**
 * One section of the plugin card: a provider the user can switch, bind an
 * account to, and pick models for, INDEPENDENTLY.
 *
 * A panel is not a region. This fork has exactly ONE panel, because the CN
 * enterprise pool (which shared the `cn` credential while billing a different
 * account and serving a different roster) and the international pool were
 * both removed. Keeping panels a separate concept from regions is what lets
 * the storage plumbing keep one slot per panel without inventing a second
 * notion of "account pool".
 */
export type TraePanel = 'cn'

/** Every panel, in card tab order. */
export const TRAE_PANELS: readonly TraePanel[] = ['cn']

/** The region whose credential/account pool a panel draws on. */
export function regionOfPanel(panel: TraePanel): TraeRegion {
  return 'cn'
}

/**
 * The provider id a panel publishes.
 *
 * Spelled as a literal rather than imported from `adapter.ts`: the adapter
 * imports this module, so a back-import would be a cycle.
 */
export function providerOfPanel(panel: TraePanel): string {
  return 'trae'
}

/** The panel that owns a provider id, or undefined for an unknown id. */
export function panelOfProvider(provider: string): TraePanel | undefined {
  return TRAE_PANELS.find(panel => providerOfPanel(panel) === provider)
}

/** Narrow a stored settings key to a panel. */
export function panelOfKey(value: unknown): TraePanel | undefined {
  return (TRAE_PANELS as readonly string[]).includes(value as string) ? value as TraePanel : undefined
}

/** One region's upstream gateway bases. */
export interface TraeRegionGateways {
  /** Chat + agent API base (the `llm_utils_chat` / raw-chat family). */
  readonly chat: string
  /** SOLO remote model directory base (`/api/remote/v1`). */
  readonly remote: string
  /** Pay/status API base; the credential's own host is preferred when known. */
  readonly pay: string
}

/**
 * Verified gateway bases for the served region (docs/INTL_SG_EVIDENCE.md §2).
 *
 * The international entry point (`coresg-normal.trae.ai`) and the enterprise
 * tenant host (`console.enterprise.trae.cn`) were removed together with the
 * pools they served: a map that lists a gateway is a map that invites a
 * request to it.
 */
export const REGION_GATEWAYS: Readonly<Record<TraeRegion, TraeRegionGateways>> = {
  cn: {
    chat: 'https://trae-api-cn.mchost.guru',
    remote: 'https://solo.trae.cn/api/remote/v1',
    pay: 'https://api.trae.cn',
  },
}

/** Region for an edition label: every edition this build scans is CN. */
export function regionOfEdition(edition: TraeEdition): TraeServiceRegion {
  return 'cn'
}

/**
 * Region from a credential's `userRegion` claim. The desktop storage spells
 * it as an object (`{"region":"CN","_aiRegion":"CN"}`); the app logs also
 * spell the bare value lowercase (`"sg"`). Both are accepted, case-blind.
 *
 * `"US"` is recognized as its own region (issue #66), and `"SG"` as the
 * international one. Both are recognized so they can be REFUSED — this build
 * serves neither, and a local verdict beats a 401 from the wrong gateway.
 */
export function regionOfUserRegion(value: unknown): TraeServiceRegion | undefined {
  const raw = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)['region']
    : value
  if (typeof raw !== 'string') return undefined
  const lowered = raw.trim().toLowerCase()
  if (lowered === 'cn') return 'cn'
  if (lowered === 'sg' || lowered === 'ai') return 'ai'
  if (lowered === 'us') return 'us'
  return undefined
}

/**
 * Region from a credential host (`.trae.ai` → ai, `.trae.cn`/`.trae.com.cn` →
 * cn, `.traeapi.us` → us).
 *
 * The foreign suffixes are checked explicitly. They are NOT special cases of
 * `.trae.cn`: `growsg-normal.trae.ai` and `grow-normal.traeapi.us` are
 * different clusters with their own pay endpoints, and this build answers a
 * token from either of them with a local refusal.
 */
export function regionOfHost(host: string | undefined): TraeServiceRegion | undefined {
  if (host === undefined) return undefined
  const trimmed = host.trim()
  if (trimmed === '') return undefined
  let hostname: string
  try {
    hostname = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`).hostname
  } catch {
    return undefined
  }
  if (hostname === 'traeapi.us' || hostname.endsWith('.traeapi.us')) return 'us'
  if (hostname === 'trae.ai' || hostname.endsWith('.trae.ai')) return 'ai'
  if (hostname === 'trae.cn' || hostname.endsWith('.trae.cn') || hostname.endsWith('.trae.com.cn')) return 'cn'
  return undefined
}

/**
 * Region of a credential: the `userRegion` claim wins, the host suffix is the
 * fallback, and the edition label is the last resort. Every level is derived
 * from data the credential itself carries, so no user configuration is needed.
 *
 * The edition fallback is only ever reached by a credential that carries
 * NEITHER a claim NOR a resolvable host (a CLI token). That matters: it is the
 * reason a foreign credential never silently becomes `cn`.
 */
export function regionOfCredential(credential: {
  edition: TraeEdition
  host?: string
  userRegion?: string
}): TraeServiceRegion {
  return regionOfUserRegion(credential.userRegion)
    ?? regionOfHost(credential.host)
    ?? regionOfEdition(credential.edition)
}

/** Whether this build actually serves the region (only `cn`). */
export function isSupportedRegion(region: TraeServiceRegion): region is TraeRegion {
  return region === 'cn'
}

/**
 * Narrow a resolved credential region to a servable bucket, or throw
 * {@link TraeUnsupportedRegionError}.
 *
 * Every gateway lookup goes through this instead of indexing
 * `REGION_GATEWAYS`/`TRAE_REMOTE_DIRECTORY_FUNCTIONS` directly: those maps hold
 * only the served cluster, and a missing index IS the bug in issue #66
 * (`REGION_GATEWAYS[regionOfCredential(us)]` silently read the `ai` entry,
 * because the resolver had already rounded the US claim down to SG).
 */
export function assertSupportedRegion(region: TraeServiceRegion): TraeRegion {
  if (!isSupportedRegion(region)) throw new TraeUnsupportedRegionError(region)
  return region
}
