/**
 * The account-pool card UI for Trae, ported from the WorkBuddy sibling.
 *
 * Mounted by {@link TraeUsageCard} inside the signed-in branch, below the
 * account table, rendered only when the usage document carries `pool` (the Host
 * omits it when the panel is unconfigured).
 *
 * This half of the feature is deliberately dumb about rules: every verdict an
 * account needs — credits, exclusion, the in-pool flag, the serving row — comes
 * pre-derived by the Host (`TraeWebPoolAccount`), so the card never re-ranks on
 * its own idea of "which account should bill". It drafts the saved preferences
 * (`TraePoolPreferences`) and writes them back through the card's verified
 * regions-write helper.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import {
  configuredAccountsOf,
  regionPoolOf,
  regionPerAccountCheckinDeviceOf,
  nextRegionPool,
  withTraePoolAction,
  withTraePoolAccount,
  withTraePoolModel,
} from '../status-paths.ts'
import type {
  TraePanel,
  TraePoolPreferences,
  TraePoolTestRowView,
  TraeWebModel,
  TraeWebPool,
  TraeWebPoolAccount,
  TraeWebPoolExclusion,
  TraeWebPoolOutcome,
  TraeWebPoolDeleteAnswer,
} from '../status-paths.ts'
import { poolFailureOf, poolFailureText, type PoolFailureInput } from './pool-failure.ts'
import { checkinVerdict } from './checkin-verdict.ts'
import { poolOverridesBinding, poolPickStateOf } from './account-switch.ts'
import { DeleteConfirm } from './delete-confirm.tsx'
import { writeSettingsField } from './TraeUsageCard.tsx'
import { POOL_TEST_TIMEOUT_MS, applyTestLine, outcomeLabel, testLinesOf } from './pool-test.ts'
import { CreditDetailButton } from './CreditDetailButton.tsx'
import { resolveRequestUrl } from './request-url.ts'
import type { TraeSettingsKey } from './locales.ts'

/**
 * A finite number or the fallback.
 *
 * The usage document is served by a Host that may be OLDER than this bundle (the
 * card ships in the client bundle and updates on refresh, the Host only on
 * restart), so a field the Host does not send yet must degrade to a usable default
 * instead of rendering `undefined` into a select.
 */
function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Probe sizes the card offers, in tokens. `0` is the minimal one-word probe.
 *
 * Deliberately a short, coarse list: the number is a spend decision (a probe at
 * 50k tokens costs real credit on every account in the batch), and offering a
 * free-text field invites values the upstream rounds away anyway.
 */
const PROBE_INPUT_TOKEN_CHOICES: readonly number[] = [0, 10_000, 20_000, 30_000, 50_000, 100_000]

/** Facts the pool document does not carry, joined from the card's roster by id. */
export interface TraePoolRowDetail {
  /** edition · credential source, already worded by the card. */
  meta?: string
  /** Token-expiry countdown, already worded, and only when it matters. */
  warn?: string
  /** `soon` = renewal ends shortly, `lapsed` = it already did. */
  warnTone?: 'soon' | 'lapsed' | undefined
}

interface AccountPoolProps {
  panel: TraePanel
  pool: TraeWebPool
  /** The panel's live model catalog, for the target-model select. */
  models: readonly TraeWebModel[]
  t: (key: TraeSettingsKey, params?: Record<string, unknown> | undefined) => string
  settingsScope?: {
    getSnapshot(): { status: string; value?: unknown; writable: boolean }
    subscribe(listener: () => void): () => void
    set(field: string, value: unknown): Promise<boolean>
  } | undefined
  /** Called after a successful save so the card can re-read the pool document. */
  onChanged?: () => void
  /**
   * Re-read the region's usage after a remove/test so rows refresh. The
   * card answers with the fetch promise, so an in-row action can await it and
   * only then clear its own busy state.
   */
  onRefresh?: (() => void | Promise<unknown>) | undefined
  /**
   * Account management (rescan, import/export), rendered inside the settings
   * block. The pool's table IS this card's account table once `pool` exists, so
   * the controls that manage accounts belong here rather than in a second table
   * above it that repeats the same names, credits and check-in states.
   */
  tools?: ReactNode
  /**
   * The right-hand side of the top action row (the rescan button). Sits on
   * the same line as the batch actions, the way the reference card puts
   * 「重新检测账号」 opposite 「一键签到 / 一键测试」.
   */
  topActions?: ReactNode | undefined
  /** edition · source and the token countdown, keyed by account id. */
  details?: Readonly<Record<string, TraePoolRowDetail>> | undefined
  /** Claim one row's check-in. */
  onClaim?: (accountId: string) => void
  /**
   * The account whose check-in claim is in flight, if any.
   *
   * The ONLY thing the pool row takes from the card: a transient UI state
   * ("领取中…"), never a measurement. Every VERDICT the row draws comes from
   * the pool's own read — see {@link checkinVerdict} and docs/HANDOFF.md:107.
   */
  claimingAccountId?: string | undefined
  /**
   * Bind a specific account by hand.
   *
   * Offered while the pool is OFF **and** while it is ON — the second case is
   * the point of this fix. The picker used to be hidden whenever the pool was
   * enabled, on the theory that the Host picks the account then; but the Host
   * only picks it AUTOMATICALLY, and a user who wants one particular account
   * had no way to say so at all. The switch now takes the pool's automatic
   * picking off first (see `./account-switch.ts`), so the picker is
   * authoritative in both modes.
   */
  onBind?: (accountId: string) => void | Promise<boolean | void>
  bindingBusy?: boolean
}

interface LogEntry {
  id: number
  tone: 'ok' | 'info' | 'warn' | 'error'
  text: string
}

/** Compare two arrays of ids order-insensitively. */
function sameIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const lhs = [...(a ?? [])].sort()
  const rhs = [...(b ?? [])].sort()
  return lhs.length === rhs.length && lhs.every((v, i) => v === rhs[i])
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
}

type T = AccountPoolProps['t']

/** `MM/DD, HH:mm` — the absolute stamp a row shows under its age. */
function shortWhen(atMs: number): string {
  const at = new Date(atMs)
  const pad = (value: number): string => (value < 10 ? `0${value}` : String(value))
  return `${pad(at.getMonth() + 1)}/${pad(at.getDate())}, ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** `MM/DD`, for a line that has room for a date but not a clock time. */
function shortDate(atMs: number): string {
  const at = new Date(atMs)
  const pad = (value: number): string => (value < 10 ? `0${value}` : String(value))
  return `${pad(at.getMonth() + 1)}/${pad(at.getDate())}`
}

function relativeAt(atMs: number, now: number, t: T): string {
  const mins = Math.max(0, Math.round((now - atMs) / 60_000))
  if (mins < 1) return t('row.poolAgoNow')
  if (mins < 60) return t('row.poolAgoMin', { n: mins })
  const hours = Math.round(mins / 60)
  if (hours < 24) return t('row.poolAgoHour', { n: hours })
  const days = Math.round(hours / 24)
  return t('row.poolAgoDay', { n: days })
}

/** A human label for every value of {@link TraeWebPoolExclusion}. */
function exclusionLabel(exclusion: TraeWebPoolExclusion, t: T): string {
  switch (exclusion) {
    case 'unusable': return t('row.poolExcludedUnusable')
    case 'rate-limited': return t('row.poolExcludedRateLimited')
    case 'model-busy': return t('row.poolExcludedModelBusy')
    case 'out-of-credit': return t('row.poolExcludedOutOfCredit')
    case 'credential-rejected': return t('row.poolExcludedCredentialRejected')
    case 'policy-rejected': return t('row.poolExcludedPolicyRejected')
    case 'plan-gated': return t('row.poolExcludedPlanGated')
    case 'not-found': return t('row.poolExcludedNotFound')
    case 'unavailable': return t('row.poolExcludedUnavailable')
    case 'failed': return t('row.poolExcludedFailed')
  }
}

function probeSourceLabel(source: 'test-batch' | 'live-request' | undefined, t: T): string {
  switch (source) {
    case 'test-batch': return t('row.poolProbeSourceTest')
    case 'live-request': return t('row.poolProbeSourceLive')
    case undefined: return t('row.poolProbeSourceUnknown')
  }
}

/** The tone to log a test row result under. */
function outcomeTone(outcome: TraeWebPoolOutcome): LogEntry['tone'] {
  return outcome === 'ok' ? 'ok' : 'warn'
}

/** The serving account (Host's answer), for the header badge. */
function servingAccount(pool: TraeWebPool): TraeWebPoolAccount | undefined {
  return pool.accounts.find(account => account.current === true)
}

/**
 * The key an armed delete bubble is held under.
 *
 * The KIND of row is part of the key on purpose: a member row and a ghost row
 * share the accountId space (the roster is polled, so an account can leave
 * `pool.accounts` and stay in the membership list — it simply changes from a
 * member row to a ghost row). Keyed by the id alone, that change would carry
 * the ARMED state onto the new row: the old bubble unmounts and the new one
 * mounts already open, so a question nobody asked pops up by itself and takes
 * the focus.
 */
function memberDeleteKey(accountId: string): string {
  return `member:${accountId}`
}

/** The armed key of a GHOST row — see {@link memberDeleteKey}. */
function ghostDeleteKey(accountId: string): string {
  return `ghost:${accountId}`
}

/**
 * Render a route refusal into a card-safe string. The error statuses the Host
 * can answer with are listed in the card doc; every one here must render as
 * TEXT (never crash). `origin-not-trusted`/`pool-unavailable` carry no body, so
 * they get a dedicated copy line keyed off the status.
 */
/** Whether one row is a saved member (dictates the in-pool tag / ghost badge). */

export function AccountPool({ panel, pool, models, t, settingsScope, onChanged, onRefresh, tools, topActions, details, onClaim, claimingAccountId, onBind, bindingBusy }: AccountPoolProps): ReactElement | null {
  // Re-read saved preferences whenever the settings scope changes (a save here,
  // or a save elsewhere / a profile import). Without this the `saved` memo is
  // keyed on `settingsScope`/`pool` field PRIMITIVES, so a write that only
  // mutates the scope (no pool identity change) would leave the draft comparing
  // against a stale snapshot and the "unsaved changes" badge stuck on.
  const [settingsTick, setSettingsTick] = useState(0)

  // Saved preferences — the SOURCE OF TRUTH for what the pool actually does.
  // NON-NEGOTIABLE: `targetModelId` must read as the saved/pool value, NOT `''`,
  // while the Host still holds the old id. Reading `''` makes a controlled
  // select show "automatic" and the NEXT save erases the user's choice.
  const saved = useMemo(() => {
    const base = regionPoolOf(settingsScope?.getSnapshot().value, panel)
    return {
      enabled: base.enabled === true,
      autoSelect: base.autoSelect !== false,
      autoCheckin: base.autoCheckin === true,
      targetModelId: base.targetModelId ?? pool.targetModelId ?? pool.staleTargetModelId ?? '',
      memberAccountIds: [...(base.memberAccountIds ?? [])],
      // 0 is a real choice ("minimal probe"), so it must not fall back to the
      // document's value: only an ABSENT field means "never touched".
      probeInputTokens: numberOr(base.probeInputTokens, numberOr(pool.probeInputTokens, 0)),
      perAccountCheckinDevice: base.perAccountCheckinDevice === true,
    }
  }, [settingsTick, settingsScope, panel, pool.targetModelId, pool.staleTargetModelId, pool.probeInputTokens])

  /**
   * Whether the running Host knows the probe-size preference at all.
   *
   * The card bundle and the Host update on different clocks (a page refresh vs a
   * restart), so an older Host serves a pool document without this field. Writing
   * a key that Host's schema does not declare would be dropped on the way in and
   * then fail the read-back check — a save that reports an error and changes
   * nothing. Hiding the row is the honest state: this Host cannot do it yet.
   */
  const probeSupported = typeof pool.probeInputTokens === 'number'

  /**
   * Whether the running Host knows the per-account check-in device switch.
   *
   * Same reasoning as {@link probeSupported}: a card newer than the Host must
   * hide a control whose save the Host schema would drop.
   */
  const perAccountDeviceSupported = typeof pool.perAccountCheckinDevice === 'boolean'

  /**
   * Whether each account has its OWN device budget today.
   *
   * The gate decides whether one account's claim blocks the others, so both
   * surfaces have to read it from the SAME place or they disagree about the
   * day's budget. Same chain as the card's: the saved mirror first (the user's
   * own choice, an explicit `false` included), then the pool document the Host
   * is running with.
   */
  const perAccountDeviceBudget = useMemo(() => {
    const saved = regionPerAccountCheckinDeviceOf(settingsScope?.getSnapshot().value, panel)
    if (typeof saved === 'boolean') return saved
    return pool.perAccountCheckinDevice === true
  }, [settingsTick, settingsScope, panel, pool.perAccountCheckinDevice])

  /**
   * Whether THIS machine already spent today's check-in on ANOTHER account.
   *
   * Read from the POOL's own projection and nothing else: `deviceCheckedIn` is
   * the Host's answer for one account ("this machine already claimed this
   * account today"). The roster's per-account read used to answer this too —
   * and that is exactly the leak the pool row must not have any more, because
   * two surfaces disagreeing about the day's budget is the same bug as the one
   * about a failed read.
   *
   * With per-account device ids ON nothing is shared, so the gate stays off.
   */
  const deviceSpent = useMemo(() => {
    if (perAccountDeviceBudget) return false
    return pool.accounts.some(account => account.deviceCheckedIn === true)
  }, [perAccountDeviceBudget, pool.accounts])

  /** Same Host/client clock rule as the other pool switches (#121). */
  const autoSelectSupported = typeof pool.autoSelect === 'boolean'

  // The draft the user edits. The membership checkbox binds HERE (NON-NEGOTIABLE
  // #4), never to `account.member`.
  const [enabled, setEnabled] = useState(saved.enabled)
  const [autoSelect, setAutoSelect] = useState(saved.autoSelect)
  const [autoCheckin, setAutoCheckin] = useState(saved.autoCheckin)
  const [targetModelId, setTargetModelId] = useState(saved.targetModelId ?? '')
  const [probeInputTokens, setProbeInputTokens] = useState(saved.probeInputTokens)
  const [perAccountCheckinDevice, setPerAccountCheckinDevice] = useState(saved.perAccountCheckinDevice)
  const [selected, setSelected] = useState(() => new Set(saved.memberAccountIds ?? []))
  const [busy, setBusy] = useState<'test' | 'delete' | 'save' | undefined>(undefined)
  const [saveError, setSaveError] = useState<string | undefined>(undefined)
  const [testing, setTesting] = useState<{ done: number } | undefined>(undefined)
  const [rows, setRows] = useState<Readonly<Record<string, TraePoolTestRowView>>>({})
  // Per-row destructive delete IN FLIGHT (`delete` drops the plugin's credential
  // copy). Same caveat as every other in-flight flag: it must not double as the
  // success marker, or a completed delete would leave the removed row showing a
  // spinner forever — so this is a transient Set cleared in `finally`.
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(() => new Set())
  // The row whose Delete is AWAITING CONFIRMATION. One key, not a set: two
  // open bubbles would leave the user with two ways to delete and no idea
  // which one was live. The key carries the row's KIND as well as its id, so
  // the armed state cannot migrate from a member row to a ghost row (or back)
  // when the polled roster changes underneath it.
  const [confirmingDeleteKey, setConfirmingDeleteKey] = useState<string | undefined>(undefined)
  // A transient guidance line telling the user where an account that could not
  // be erased actually lives (a Trae desktop login the plugin does not own).
  const [deleteHint, setDeleteHint] = useState<
    | { kind: 'still-signed-in'; accountId: string; accountName: string; hadCopy: boolean }
    | { kind: 'app-running'; accountId: string; accountName: string; apps: readonly string[] }
    | { kind: 'removed-but-signed-in'; accountId: string; accountName: string }
    | undefined
  >(undefined)
  const [log, setLog] = useState<LogEntry[]>([])
  const [now, setNow] = useState(Date.now())
  const logId = useRef(0)
  const mountRef = useRef(true)

  useEffect(() => { mountRef.current = true; return () => { mountRef.current = false } }, [])

  useEffect(() => settingsScope?.subscribe(() => { setSettingsTick(tick => tick + 1) }), [settingsScope])

  /**
   * Close the confirmation bubble.
   *
   * Stable on purpose: the bubble's outside-press listener is re-subscribed
   * whenever this identity changes, and a fresh closure on every render would
   * churn that listener for nothing.
   */
  const closeConfirm = useCallback(() => { setConfirmingDeleteKey(undefined) }, [])

  useEffect(() => {
    // Any other action (a batch test, a save) takes the card over; an open
    // bubble would then hover over a card that is already doing something else.
    if (busy !== undefined) setConfirmingDeleteKey(undefined)
  }, [busy])

  const pushLog = (tone: LogEntry['tone'], text: string) => {
    if (!mountRef.current) return
    // Take the id OUTSIDE the updater: React may call an updater twice (StrictMode,
    // or a re-render of a batched update), and a mutable ref read inside it hands
    // the same id to two entries — which shows up as duplicate React keys.
    logId.current += 1
    const id = logId.current
    setLog(prev => [...prev.slice(-49), { id, tone, text }])
  }

  // Ghost members: saved but resolving to no local sign-in. They MUST still
  // render (as checked rows) so the user can see and remove them (#5).
  const knownIds = useMemo(() => new Set(pool.accounts.map(account => account.accountId)), [pool])
  const ghosts = useMemo(() => {
    const names = pool.memberNames ?? {}
    // Prefer the Host's canonical saved membership when present: raw settings
    // can still carry a pre-UID-fusion id (`legacyIds` alias) that the Host has
    // already folded into a real account row — drawing it again as a ghost is
    // the phantom row users kept trying to delete.
    const canonicalSaved = Array.isArray(pool.memberAccountIds) ? new Set(pool.memberAccountIds) : undefined
    const result: { accountId: string; accountName: string }[] = []
    for (const id of saved.memberAccountIds ?? []) {
      if (knownIds.has(id)) continue
      if (canonicalSaved !== undefined && !canonicalSaved.has(id)) continue
      // A blank saved name must not render as an empty row: the row is how the
      // user finds and deletes the copy, so fall back to the id it is keyed by.
      const name = names[id]
      result.push({ accountId: id, accountName: name === undefined || name === '' ? id : name })
    }
    return result
  }, [saved, pool, knownIds])

  /**
   * The armed bubble must not outlive the row that armed it.
   *
   * The roster is polled, so a row can disappear — or change kind — without
   * the user doing anything. An armed key with no row behind it would open a
   * bubble by itself the moment an account with that id came back.
   */
  useEffect(() => {
    if (confirmingDeleteKey === undefined) return
    const separator = confirmingDeleteKey.indexOf(':')
    const kind = separator === -1 ? '' : confirmingDeleteKey.slice(0, separator)
    const accountId = separator === -1 ? confirmingDeleteKey : confirmingDeleteKey.slice(separator + 1)
    const stillRendered = kind === 'member'
      ? pool.accounts.some(account => account.accountId === accountId)
      : kind === 'ghost'
        ? ghosts.some(ghost => ghost.accountId === accountId)
        : false
    if (!stillRendered) setConfirmingDeleteKey(undefined)
  }, [confirmingDeleteKey, pool, ghosts])

  // Dirty compares enabled / targetModelId / membership ids ORDER-INSENSITIVELY (#3).
  const dirty = enabled !== saved.enabled
    || (autoSelectSupported && autoSelect !== saved.autoSelect)
    || autoCheckin !== saved.autoCheckin
    || (targetModelId ?? '') !== (saved.targetModelId ?? '')
    || (probeSupported && probeInputTokens !== saved.probeInputTokens)
    || (perAccountDeviceSupported && perAccountCheckinDevice !== saved.perAccountCheckinDevice)
    || !sameIds([...selected], saved.memberAccountIds)

  const writable = settingsScope?.getSnapshot().writable === true

  // Reset the draft when the saved preferences change identity (after a save or
  // a settings re-read elsewhere) — but field by field. One effect keyed on the
  // whole saved value would also fire for the in-row 移除, which writes ONLY the
  // membership, and would silently revert a switch or target model the user is
  // still editing but has not saved.
  useEffect(() => { setAutoCheckin(saved.autoCheckin) }, [panel, saved.autoCheckin])
  const savedMemberKey = useMemo(() => [...(saved.memberAccountIds ?? [])].sort().join('\u0000'), [saved])
  useEffect(() => { setEnabled(saved.enabled) }, [panel, saved.enabled])
  useEffect(() => { setAutoSelect(saved.autoSelect) }, [panel, saved.autoSelect]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTargetModelId(saved.targetModelId ?? '') }, [panel, saved.targetModelId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setProbeInputTokens(saved.probeInputTokens) }, [panel, saved.probeInputTokens]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPerAccountCheckinDevice(saved.perAccountCheckinDevice) }, [panel, saved.perAccountCheckinDevice]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelected(new Set(saved.memberAccountIds ?? [])) }, [panel, savedMemberKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const savedKey = useMemo(() => `${panel}:${saved.enabled}:${saved.autoSelect}:${saved.targetModelId ?? ''}:${saved.probeInputTokens}:${saved.perAccountCheckinDevice}:${savedMemberKey}`, [panel, saved.enabled, saved.autoSelect, saved.targetModelId, saved.probeInputTokens, saved.perAccountCheckinDevice, savedMemberKey])
  useEffect(() => { setSaveError(undefined) }, [savedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleMember = (accountId: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(accountId)) next.delete(accountId)
      else next.add(accountId)
      return next
    })
  }

  const selectAll = () => {
    setSelected(new Set([...pool.accounts.map(a => a.accountId), ...(saved.memberAccountIds ?? [])]))
  }
  const selectNone = () => setSelected(new Set())

  const discard = () => {
    setEnabled(saved.enabled)
    setAutoSelect(saved.autoSelect)
    setAutoCheckin(saved.autoCheckin)
    setTargetModelId(saved.targetModelId ?? '')
    setProbeInputTokens(saved.probeInputTokens)
    setPerAccountCheckinDevice(saved.perAccountCheckinDevice)
    setSelected(new Set(saved.memberAccountIds ?? []))
    setSaveError(undefined)
    pushLog('info', t('row.poolLogDiscarded'))
    setNow(Date.now())
  }

  const save = async (): Promise<void> => {
    if (!writable || busy !== undefined) return
    setBusy('save')
    setSaveError(undefined)
    try {
      const next: TraePoolPreferences = {
        enabled,
        ...(autoSelectSupported ? { autoSelect } : {}),
        autoCheckin,
        ...(targetModelId === '' ? {} : { targetModelId }),
        memberAccountIds: [...selected],
        ...(probeSupported ? { probeInputTokens } : {}),
        ...(perAccountDeviceSupported ? { perAccountCheckinDevice } : {}),
      }
      await writeSettingsField(
        settingsScope,
        'regions',
        nextRegionPool(settingsScope.getSnapshot().value, panel, next),
        readBack => {
          const readPool = regionPoolOf(readBack, panel)
          return readPool.autoCheckin === next.autoCheckin
            && (!autoSelectSupported || (readPool.autoSelect !== false) === autoSelect)
            && readPool.enabled === (next.enabled ?? false)
            && sameIds(readPool.memberAccountIds, next.memberAccountIds)
            && (readPool.targetModelId ?? '') === (next.targetModelId ?? '')
            && (!probeSupported || (readPool.probeInputTokens ?? 0) === probeInputTokens)
            && (!perAccountDeviceSupported || (readPool.perAccountCheckinDevice === true) === perAccountCheckinDevice)
        },
      )
      pushLog('ok', t('row.poolLogSaved'))
      onChanged?.()
      onRefresh?.()
      setNow(Date.now())
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      setSaveError(t('row.poolSaveFailed', { message }))
      pushLog('error', t('row.poolLogSaveFailed'))
    } finally {
      if (mountRef.current) setBusy(undefined)
    }
  }

  const runTest = async (): Promise<void> => {
    if (busy !== undefined) return
    const members = [...selected]
    if (members.length === 0) { pushLog('warn', t('row.poolLogNoMembers')); return }
    setBusy('test')
    setRows({})
    setTesting({ done: 0 })
    setNow(Date.now())
    const targetLabel = targetModelId === '' ? t('row.poolTargetAutoOption') : (models.find(m => m.id === targetModelId)?.name ?? targetModelId)
    pushLog('info', t('row.poolLogTestStart', { count: members.length, model: targetLabel }))
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, POOL_TEST_TIMEOUT_MS)
    try {
      const response = await fetch(resolveRequestUrl(withTraePoolModel(withTraePoolAction(panel, 'test'), targetModelId)), { method: 'POST', signal: controller.signal })
      // Checked BEFORE the stream is read. A refusal (409 no-target-model, 403,
      // 503) carries a plain JSON body, and feeding that to the NDJSON reader
      // yielded zero lines — which the caller then reported as "the pool
      // answered nothing usable", discarding the reason the route had just
      // given. Every sibling request in this file already does this.
      if (!response.ok) throw new Error(await poolFailureOf(t, response))
      const seen = new Set<string>()
      let sawAny = false
      // Streamed, so each finished account lands while the rest still run.
      for await (const line of testLinesOf(response)) {
        const used = applyTestLine(line, t, r => {
          // The Host streams a `{row}` per account and then a final `{rows}`
          // summary that repeats them. Logging both would print every account
          // twice for ONE click, so the second sighting only refreshes the cell.
          const fresh = !seen.has(r.accountId)
          setRows(prev => ({ ...prev, [r.accountId]: r }))
          if (!fresh) return
          seen.add(r.accountId)
          if (mountRef.current) setTesting({ done: seen.size })
          pushLog(outcomeTone(r.outcome), t('row.poolLogTestRow', { accountName: r.accountName, outcome: outcomeLabel(r.outcome, t) }))
        }, errorText => {
          pushLog('error', t('row.poolLogBatchFailed', { message: errorText }))
        })
        if (used) sawAny = true
      }
      if (!sawAny) throw new Error(t('row.poolLogGeneric'))
      pushLog('ok', t('row.poolLogTestDone'))
      onRefresh?.()
      setNow(Date.now())
    } catch (error: unknown) {
      pushLog('error', t(
        controller.signal.aborted ? 'row.poolLogTimeout' : 'row.poolLogBatchFailed',
        { message: error instanceof Error ? error.message : String(error) },
      ))
    } finally {
      clearTimeout(timer)
      if (mountRef.current) { setBusy(undefined); setTesting(undefined) }
    }
  }

  const runSingleTest = async (account: TraeWebPoolAccount): Promise<void> => {
    if (busy !== undefined) return
    setBusy('test')
    setNow(Date.now())
    const targetLabel = targetModelId === '' ? t('row.poolTargetAutoOption') : (models.find(m => m.id === targetModelId)?.name ?? targetModelId)
    pushLog('info', t('row.poolLogRowTesting', { accountName: account.accountName }))
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, POOL_TEST_TIMEOUT_MS)
    try {
      const response = await fetch(resolveRequestUrl(withTraePoolModel(withTraePoolAccount(panel, 'test', account.accountId), targetModelId)), { method: 'POST', signal: controller.signal })
      // Same reason as the batch above: a 409/403/503 body is JSON, not NDJSON.
      if (!response.ok) throw new Error(await poolFailureOf(t, response))
      let sawAny = false
      const logged = new Set<string>()
      for await (const line of testLinesOf(response)) {
        const used = applyTestLine(line, t, r => {
          setRows(prev => ({ ...prev, [r.accountId]: r }))
          // Same reason as the batch: `{row}` lines and the trailing `{rows}`
          // summary describe the same account, and one click logs it once.
          if (logged.has(r.accountId)) return
          logged.add(r.accountId)
          pushLog(outcomeTone(r.outcome), t('row.poolLogTestRow', { accountName: r.accountName, outcome: outcomeLabel(r.outcome, t), model: targetLabel }))
        }, errorText => {
          pushLog('error', t('row.poolLogBatchFailed', { message: errorText }))
        })
        if (used) sawAny = true
      }
      if (!sawAny) throw new Error(t('row.poolLogGeneric'))
      onRefresh?.()
      setNow(Date.now())
    } catch (error: unknown) {
      pushLog('error', t(
        controller.signal.aborted ? 'row.poolLogTimeout' : 'row.poolLogBatchFailed',
        { message: error instanceof Error ? error.message : String(error) },
      ))
    } finally {
      clearTimeout(timer)
      if (mountRef.current) setBusy(undefined)
    }
  }

  /**
   * Persist the removal of ONE account out of this panel's membership.
   *
   * The slot written is the SAVED slot with ONLY `memberAccountIds` replaced —
   * never the draft's switch or target model, because the card's own hint
   * promises only the in-row actions take effect immediately
   * (「开关与目标模型是偏好，改完要保存」), and never the DOCUMENT's effective
   * target model either: that falls back to the free model when the user left
   * the choice automatic, so writing it back would pin a model they never chose.
   * The membership written is the DRAFT minus the removed id, so a checkbox the
   * user already toggled on another row is not silently discarded by the
   * settings re-read this write triggers.
   */
  const persistRemoval = async (accountId: string): Promise<void> => {
    const scope = settingsScope
    if (scope === undefined) throw new Error(t('row.poolLogSaveFailed'))
    const base = regionPoolOf(scope.getSnapshot().value, panel)
    const next: TraePoolPreferences = {
      ...base,
      memberAccountIds: [...selected].filter(id => id !== accountId),
    }
    await writeSettingsField(
      scope,
      'regions',
      nextRegionPool(scope.getSnapshot().value, panel, next),
      readBack => {
        const readPool = regionPoolOf(readBack, panel)
        return !readPool.memberAccountIds?.includes(accountId)
          && sameIds(readPool.memberAccountIds, next.memberAccountIds)
          && (readPool.enabled ?? false) === (base.enabled ?? false)
          && (readPool.targetModelId ?? '') === (base.targetModelId ?? '')
          && (readPool.probeInputTokens ?? 0) === (base.probeInputTokens ?? 0)
      },
    )
  }

  /**
   * Remove a saved-but-unreachable (ghost) membership entry from the pool list
   * ONLY. Unlike `deleteAccount`, this NEVER calls `/delete` and never signs
   * the account out or deletes a credential copy — the ghost's local copy is
   * already gone or unreadable, so deleting it from this machine would be both
   * misleading and destructive. Writes the Host-canonical membership minus the
   * removed id, which also cleans stale pre-fusion aliases out of settings.
   */
  const removeGhost = async (ghost: { accountId: string; accountName: string }): Promise<void> => {
    if (busy !== undefined || deletingIds.has(ghost.accountId)) return
    setConfirmingDeleteKey(undefined)
    setBusy('delete')
    setDeletingIds(prev => new Set(prev).add(ghost.accountId))
    try {
      const scope = settingsScope
      if (scope === undefined) throw new Error(t('row.poolLogSaveFailed'))
      const base = regionPoolOf(scope.getSnapshot().value, panel)
      const source = Array.isArray(pool.memberAccountIds) ? pool.memberAccountIds : (base.memberAccountIds ?? [])
      const next = source.filter(id => id !== ghost.accountId)
      await writeSettingsField(
        scope,
        'regions',
        nextRegionPool(scope.getSnapshot().value, panel, { ...base, memberAccountIds: next }),
        readBack => {
          const readPool = regionPoolOf(readBack, panel)
          return !readPool.memberAccountIds?.includes(ghost.accountId)
        },
      )
      setSelected(prev => {
        const nextSet = new Set(prev)
        nextSet.delete(ghost.accountId)
        return nextSet
      })
      pushLog('ok', t('row.poolGhostRemoved', { accountName: ghost.accountName }))
      await onRefresh?.()
    } catch (error: unknown) {
      pushLog('error', t('row.poolLogSaveFailed'))
    } finally {
      setDeletingIds(prev => {
        const next = new Set(prev)
        next.delete(ghost.accountId)
        return next
      })
      setBusy(undefined)
    }
  }

  /**
   * Product names for the desktop apps a delete touched or was blocked by.
   *
   * Only two product names exist in this build (CN and TRAE SOLO); an older
   * profile can still name an `sg` edition, and it is labelled as the CN app
   * because that is the only Trae desktop product this build talks to.
   */
  const appLabels = (editions: readonly string[]): string =>
    editions
      .map(edition => (edition === 'solo' || edition === 'solo-sg' ? t('row.editionSolo') : t('row.editionCn')))
      .join('、')

  /**
   * Delete an account from this machine: drop the plugin's own credential copy,
   * then erase the account's login from Trae's `storage.json`, then clear every
   * account-holder this card holds (pool probe, settings membership, draft
   * selection, the serving binding it may have held).
   *
   * The app half is what makes the row actually disappear. It has one failure
   * mode worth its own message: a RUNNING Trae flushes its in-memory state back
   * over the file, so the Host refuses and names the app, and the card says to
   * quit it instead of reporting a generic failure the user cannot act on.
   *
   * The row leaves the pool as soon as the PLUGIN's copy is gone, even when the
   * Trae app still holds the login: the Host lists only the accounts it holds a
   * copy of, so the saved membership has to follow the account out — otherwise
   * the stale id outlives the row and the account comes back as a ghost the user
   * has to delete a second time. Every answer the Host gives is followed by a
   * refresh, because waiting for the user to reopen the panel was the bug this
   * replaces: the deleted account sat in the roster until then.
   */
  const deleteAccount = async (account: { accountId: string; accountName: string }): Promise<void> => {
    if (busy !== undefined || deletingIds.has(account.accountId)) return
    // The bubble is gone by now: the user confirmed inside it. Close it by id
    // as well, so a delete started from anywhere else cannot leave a bubble
    // hovering over a row that is already gone.
    setConfirmingDeleteKey(undefined)
    setBusy('delete')
    setDeletingIds(prev => new Set(prev).add(account.accountId))
    setDeleteHint(undefined)
    try {
      const response = await fetch(resolveRequestUrl(withTraePoolAccount(panel, 'delete', account.accountId)), { method: 'POST' })
      const body = await response.json() as (TraeWebPoolDeleteAnswer & { reason?: string }) | undefined
      if (!response.ok) throw new Error(await poolFailureOf(t, response))
      const deleted = body?.deleted === true
      const stillSignedIn = body?.stillSignedIn === true
      // `hadCopy` is ABSENT on a Host that predates the field: the card then
      // falls back to the generic wording instead of guessing.
      const hadCopy = body?.hadCopy !== false
      const blocked = body?.blockedApps ?? []
      // The plugin's own copy is what a pool row is made of. Once it is erased
      // the account has LEFT the plugin, even when the Trae app still holds the
      // login — so the membership has to follow it out (see the comment above).
      const copyErased = deleted || (hadCopy && stillSignedIn)
      if (!copyErased) {
        // Nothing was erased for the plugin: the account is still fully here, so
        // the row stays and the delete is reported as not confirmed.
        pushLog('error', t('row.poolRowDeleteError', { accountName: account.accountName, message: t('row.poolRowDeleteFailed') }))
        setNow(Date.now())
        await onRefresh?.()
        return
      }
      // Drop the plugin's own membership preference for this account so a stale
      // `memberAccountIds` entry cannot resurrect it (single-writer rule).
      const wasMember = (saved.memberAccountIds ?? []).includes(account.accountId)
      let saveFailed = false
      if (wasMember) {
        if (!writable) {
          saveFailed = true
          setSaveError(t('row.poolSaveFailed', { message: t('row.poolLogSaveFailed') }))
          pushLog('error', t('row.poolLogSaveFailed'))
        } else {
          try {
            await persistRemoval(account.accountId)
          } catch (error: unknown) {
            saveFailed = true
            const message = error instanceof Error ? error.message : String(error)
            setSaveError(t('row.poolSaveFailed', { message }))
            pushLog('error', t('row.poolLogSaveFailed'))
          }
        }
      }
      setSelected(prev => { const next = new Set(prev); next.delete(account.accountId); return next })
      // A failed membership write is the whole outcome: the plugin copy is gone
      // but the saved preference still lists the account, so it comes back on the
      // next read. Logging "deleted" (or the sign-out hint) here would announce a
      // state the next poll immediately contradicts.
      if (!saveFailed) {
        if (deleted) {
          if (stillSignedIn) {
            // A partial outcome: something still carries the account (an older Host
            // that never touches the app login, or a rewrite that did not verify).
            // Say which case rather than claiming a deletion that did not stick.
            // `hadCopy === false` means the account lives ONLY in the Trae app.
            setDeleteHint({ kind: 'still-signed-in', accountId: account.accountId, accountName: account.accountName, hadCopy })
            pushLog('warn', t(hadCopy ? 'row.poolRowDeleteStillSigned' : 'row.poolRowDeleteNoCopy', { accountName: account.accountName }))
          } else {
            const signedOut = body?.signedOutApps ?? []
            pushLog('ok', signedOut.length === 0
              ? t('row.poolRowDeleted', { accountName: account.accountName })
              : t('row.poolRowDeletedSignedOut', { accountName: account.accountName, apps: appLabels(signedOut) }))
          }
        } else if (blocked.length > 0) {
          // A running Trae owns the file the app half would rewrite, so the
          // app-side login survives: the plugin's copy is gone, the app's is not.
          setDeleteHint({ kind: 'app-running', accountId: account.accountId, accountName: account.accountName, apps: blocked })
          pushLog('warn', t('row.poolRowDeleteAppRunning', { accountName: account.accountName, apps: appLabels(blocked) }))
        } else {
          // The app still holds the login (a rewrite that did not take). The row
          // leaves the pool all the same; what is left on this machine is the
          // app's login, so the card names it instead of claiming a clean delete.
          setDeleteHint({ kind: 'removed-but-signed-in', accountId: account.accountId, accountName: account.accountName })
          pushLog('warn', t('row.poolRowDeleteStillSigned', { accountName: account.accountName }))
        }
      }
      setNow(Date.now())
      // The Host answered, so the list is re-read. The delete left a tombstone
      // behind, so the refresh cannot mirror the account back in.
      await onRefresh?.()
    } catch (error: unknown) {
      pushLog('error', t('row.poolRowDeleteError', { accountName: account.accountName, message: error instanceof Error ? error.message : String(error) }))
    } finally {
      if (mountRef.current) {
        setBusy(undefined)
        setDeletingIds(prev => {
          const next = new Set(prev)
          next.delete(account.accountId)
          return next
        })
      }
    }
  }

  const noCandidate = pool.noCandidate
  const showNoCandidate = pool.enabled && noCandidate !== undefined
  const serving = servingAccount(pool)
  /**
   * Whether the pool is overruling the saved binding right now.
   *
   * Read from the SAVED preferences (the same place the Host reads them), not
   * from the draft: the question is what the Host will do with the binding the
   * user is about to write.
   */
  const poolPicks = poolOverridesBinding(poolPickStateOf({ enabled: saved.enabled, autoSelect: saved.autoSelect }))
  /**
   * What the pool is doing RIGHT NOW, for the mode chip.
   *
   * The chip answers a different question from the switch above it: the switch
   * shows the pending edit, the chip shows the running mode. It reads the
   * document the Host serves, and falls back to the saved preference when an
   * older Host does not send the field.
   *
   * "The pool picks" means the pool OVERRULES the binding — which needs BOTH
   * switches, not just "the pool is on". A pool that is on but has its
   * automatic picking off is a pool you pick from, and the chip saying
   * 「自动选择」 there was the same lie the switch had: it promised the pool
   * would choose, and the binding was in charge all along.
   */
  const runningPicks = pool.enabled === true && (pool.autoSelect ?? saved.autoSelect) !== false
  /**
   * The accounts the picker may offer.
   *
   * Only accounts this machine can actually bill: a ghost row (saved, sign-in
   * gone) has no credential, so binding it would look like a click that did
   * nothing. The serving account is added when the pool document does not list
   * it, because the picker shows it as the current value and a select whose
   * value matches no option renders blank — "nobody is billing" for an account
   * that is.
   */
  const bindableAccounts = useMemo(() => {
    const list = pool.accounts.filter(account => account.reachable !== false)
    if (serving === undefined) return list
    return list.some(account => account.accountId === serving.accountId) ? list : [...list, serving]
  }, [pool.accounts, serving])
  /**
   * Bind the account the user picked, and say what it did.
   *
   * The switch itself lives in the card (it owns the verified writes); what
   * this adds is the pool's own account of it. The outcome is READ BACK here
   * instead of taken from the switch's promise: the switch reports its own
   * failures on the card, and a pool log that claimed a binding nobody made
   * would be a second lie about the same click.
   */
  const bindAccount = async (accountId: string): Promise<void> => {
    if (onBind === undefined) return
    const name = pool.accounts.find(account => account.accountId === accountId)?.accountName ?? accountId
    const wasPicking = poolPicks
    try {
      const landed = await onBind(accountId)
      if (landed === false) {
        pushLog('error', t('row.poolLogSwitchFailed', { accountName: name }))
        return
      }
      // An implementation that reports nothing gets a READ BACK instead. The
      // snapshot can lag one tick behind the write, so this is the fallback
      // path, not the primary one: the card's own answer is the one that
      // verified the write against the Host.
      if (landed !== true) {
        const bound = configuredAccountsOf(settingsScope?.getSnapshot().value)[panel] === accountId
        if (!bound) {
          pushLog('error', t('row.poolLogSwitchFailed', { accountName: name }))
          return
        }
      }
      pushLog('ok', wasPicking
        ? t('row.poolLogSwitchPinned', { accountName: name })
        : t('row.poolLogSwitched', { accountName: name }))
      await onRefresh?.()
      setNow(Date.now())
    } catch (error: unknown) {
      pushLog('error', t('row.poolLogSwitchFailedWith', {
        accountName: name,
        message: error instanceof Error ? error.message : String(error),
      }))
    }
  }
  /**
   * The batch buttons are disabled for reasons the user cannot see (they are not
   * under the pointer, so a `title` only helps after a hover). Name them here.
   */
  const actionNotes: string[] = []
  if (selected.size === 0) actionNotes.push(t('row.poolActionNoteNoMembers'))
  if (pool.targetModelSource === 'none') actionNotes.push(t('row.poolActionNoteTestNone'))

  return (
    <section className="dsm-trae-pool" aria-label={t('row.poolTitle')}>
      {/* The header is the title plus ONE answer to "who is billing?". That
          answer is the manual picker — the control already carries the account
          name, so a badge repeating it would state the same fact twice in one
          row of pixels. The picker is drawn whether the pool is on or off: with
          the pool on it is the only way to say "THIS account", and without it
          the answer to "who is billing" was a question the user could not ask. */}
      <div className="dsm-trae-pool-head">
        <h3 className="dsm-trae-pool-title">{t('row.poolTitle')}</h3>
        {onBind !== undefined
          ? <select
              className="dsm-trae-select dsm-trae-pool-account-select"
              aria-label={t('row.poolManualAccountLabel')}
              value={serving?.accountId ?? ''}
              disabled={bindingBusy === true || !writable}
              onChange={(event) => {
                const next = event.target.value
                if (next !== '') { void bindAccount(next) }
              }}
            >
              {serving === undefined
                ? <option value="" disabled>{t('row.poolManualAccountNone')}</option>
                : null}
              {bindableAccounts
                .map(account =>
                  <option key={account.accountId} value={account.accountId}>{account.accountName}</option>)}
            </select>
          : serving === undefined
            ? null
            : <span className="dsm-trae-pool-current">{t('row.poolCurrentHeader', { account: serving.accountName })}</span>}
      </div>
      {/* What the picker will do, said BEFORE the click. A control that changes
          the mode silently is a control the user has to trust blindly — and
          this one turns the pool's automatic picking off, which is a decision
          about the user's money. */}
      {poolPicks
        ? <p className="dsm-trae-pool-note">{t('row.poolManualPickHint')}</p>
        : null}

      {/* The mode switch, FIRST. It used to be the last row of the settings box —
          about a hundred lines below the member table whose every column changes
          meaning with it (「未入池」 only matters while the pool is what picks).
          This page has exactly two modes, "the pool picks" and "you pick"; the
          control that selects between them has to come before the mode-specific
          controls, not after all of them.

          It keeps the `dsm-trae-pool-settings` class on purpose: that is the
          settings-GROUP style (bordered, stacked rows). */}
      <div className="dsm-trae-pool-settings dsm-trae-pool-modebar">
        <div className="dsm-trae-pool-modebar-row">
          <label className="dsm-trae-switch dsm-trae-switch-pill">
            <input
              type="checkbox"
              checked={enabled}
              disabled={busy !== undefined || !writable}
              aria-label={t('row.poolEnabled')}
              onChange={(e) => { setEnabled(e.target.checked) }}
            />
          </label>
          <b className="dsm-trae-pool-modebar-label">{t('row.poolEnabled')}</b>
          {/* The RUNNING mode, not the draft: the switch shows the pending edit
              and the 「未保存」 chip beside it says that edit is pending, which
              leaves this chip free to answer the different question — what is
              the pool doing right now? Reading the draft here would label the
              page 「自动挑号」 while the saved pool was still off and the manual
              picker was still in charge. */}
          {/* The RUNNING mode needs BOTH switches, not just 「the pool is on」:
              a pool that is on but has its automatic picking off leaves the
              binding in charge, so calling that 「自动选择」 promised the pool
              would choose when the user's own choice was the one billing. */}
          <span className="dsm-trae-pool-modebar-state">
            {runningPicks ? t('row.poolModeAuto') : t('row.poolModeManual')}
          </span>
          {/* Unsaved state sits beside the switch because the switch is the first
              thing a user can dirty. It used to hang on the settings heading,
              i.e. below everything it warned about. */}
          {dirty ? <span className="dsm-trae-pool-dirty" role="status">{t('row.poolDirty')}</span> : null}
        </div>
        {/* ONE line, and only one. The same paragraph used to stand under the
            switch at the bottom of the page as well, which read as a developer
            note that had leaked into the card. */}
        <p className="dsm-trae-pool-note">{t('row.poolEnabledHint')} {t('row.poolFailoverHint')}</p>
        {autoSelectSupported ? <div className="dsm-trae-pool-set">
          <span className="dsm-trae-pool-set-copy">
            <b>{t('row.poolAutoSelect')}</b>
            <span>{t('row.poolAutoSelectHint')}</span>
          </span>
          <span className="dsm-trae-pool-set-ctl">
            <label className="dsm-trae-switch dsm-trae-switch-pill">
              <input type="checkbox" checked={autoSelect}
                disabled={busy !== undefined || !writable}
                aria-label={t('row.poolAutoSelect')}
                onChange={event => { setAutoSelect(event.target.checked) }} />
            </label>
          </span>
        </div> : null}
        {panel === 'cn' && pool.checkinSupported && typeof pool.autoCheckin === 'boolean' ? <div className="dsm-trae-pool-auto-checkin">
          <div className="dsm-trae-pool-modebar-row">
            <label className="dsm-trae-switch dsm-trae-switch-pill">
              <input type="checkbox" checked={autoCheckin} disabled={busy !== undefined || !writable}
                aria-label={t('row.poolAutoCheckin')} onChange={event => { setAutoCheckin(event.target.checked) }} />
            </label>
            <b className="dsm-trae-pool-modebar-label">{t('row.poolAutoCheckin')}</b>
          </div>
          <p className="dsm-trae-pool-note">{t('row.poolAutoCheckinHint')}</p>
          <p className="dsm-trae-pool-note">{t('row.poolAutoCheckinDeviceHint')}</p>

          {pool.autoCheckin === true ? <p className="dsm-trae-pool-auto-checkin-status" role="status">{
            pool.autoCheckinState?.deviceBlocked === true ? t('row.poolAutoCheckinDeviceDone')
              : pool.autoCheckinState !== undefined ? t(pool.autoCheckinState.failures > 0 ? 'row.poolAutoCheckinRetry' : 'row.poolAutoCheckinProgress', { count: pool.autoCheckinState.done })
                : t('row.poolAutoCheckinWaiting')
          }</p> : null}
        </div> : null}

        {/* The switch governs BOTH the automatic run and a manual 「一键签到」, so
            it lives beside the check-in block rather than inside the auto-check-in
            one: a user who never turns auto on still needs it for the button. */}
        {panel === 'cn' && pool.checkinSupported && perAccountDeviceSupported ? <div className="dsm-trae-pool-set">
          <span className="dsm-trae-pool-set-copy">
            <b>{t('row.poolPerAccountDevice')}</b>
            <span>{t('row.poolPerAccountDeviceHint')}</span>
          </span>
          <span className="dsm-trae-pool-set-ctl">
            <label className="dsm-trae-switch dsm-trae-switch-pill">
              <input type="checkbox" checked={perAccountCheckinDevice}
                disabled={busy !== undefined || !writable}
                aria-label={t('row.poolPerAccountDevice')}
                onChange={event => { setPerAccountCheckinDevice(event.target.checked) }} />
            </label>
          </span>
        </div> : null}
      </div>

      {/* "Billing now" and "in the pool" are orthogonal, and a row cannot say
          both without looking self-contradictory. The explanation has to exist
          SOMEWHERE, so it goes here — in one line, and only in the state that
          needs it. */}
      {pool.enabled === true && serving !== undefined && serving.member !== true
        ? <p className="dsm-trae-pool-note dsm-trae-pool-serving-note" role="status">
            {t('row.poolServingOutside', { account: serving.accountName })}
          </p>
        : null}

      {saved.enabled === true && enabled === false
        ? <p className="dsm-trae-pool-off-notice" role="status">{t('row.poolOffNotice')}</p>
        : null}

      {/* Failover needs somewhere to go. A pool whose members are all excluded
          (or that has none) reports the failure instead of retrying, so say so
          here — above the member list, before the user starts ticking boxes. */}
      {showNoCandidate ? <NoCandidateNotice noCandidate={noCandidate} t={t} /> : null}

      {/* Membership table. Ghost members keep rendering as checked rows. */}
      <div className="dsm-trae-pool-card">
        <div className="dsm-trae-pool-card-head">
          <h3 className="dsm-trae-pool-card-title">{t('row.poolMembersTitle')}</h3>
          <div className="dsm-trae-pool-card-tools">
            <span className="dsm-trae-pool-count">{t('row.poolSelectedCount', { count: selected.size, total: pool.accounts.length + ghosts.length })}</span>
            <button type="button" className="dsm-btn dsm-btn-outline" disabled={busy !== undefined} onClick={selectAll}>{t('row.poolSelectAll')}</button>
            <button type="button" className="dsm-btn dsm-btn-outline" disabled={busy !== undefined} onClick={selectNone}>{t('row.poolSelectNone')}</button>
          </div>
        </div>
        {/* The batch bar sits HERE — under the member heading, above the rows —
            because every button on it acts on the set that heading describes:
            「已选 N / M」 and 全部 / 清空 are one line above, the checkboxes they
            count are one line below. It used to stand ABOVE the whole member
            block, where it read as a page-level toolbar and had the buttons
            asking "act on WHICH accounts?" a full block before the control that
            answers it.

            The batch check-in button is still absent on purpose: Trae allows ONE
            check-in per DEVICE per day, so after this machine spent its claim
            the button could only ever be disabled for the rest of the day — a
            permanent dead control. The per-account claim in the table below is
            the remaining path.

            Why both buttons are dead is stated right under them: the reason was
            once an amber banner above the member table, a whole screen away from
            the buttons it explained. */}
        <div className="dsm-trae-pool-actions">
          <button
            type="button"
            className="dsm-btn dsm-btn-outline dsm-trae-pool-action-test"
            disabled={busy !== undefined || selected.size === 0 || pool.targetModelSource === 'none'}
            title={pool.targetModelSource === 'none' ? t('row.poolTargetNoneHint') : undefined}
            onClick={() => { void runTest() }}
          >
            {busy === 'test' ? t('row.poolTesting') : t('row.poolTestAll')}
          </button>
          {(busy === 'test' || testing !== undefined)
            ? <span className="dsm-trae-pool-busy" role="status">{t('row.poolBusyHint')}</span>
            : null}
          {topActions === undefined ? null : <span className="dsm-trae-pool-actions-end">{topActions}</span>}
        </div>
        {actionNotes.length === 0 ? null : <p className="dsm-trae-pool-action-note">{actionNotes.join(' · ')}</p>}
        <div className={pool.checkinSupported ? 'dsm-trae-pool-table' : 'dsm-trae-pool-table dsm-trae-pool-table-no-checkin'} role="table" aria-label={t('row.poolMembersTitle')}>
          <MemberRowHeader t={t} checkinSupported={pool.checkinSupported} />
          {pool.accounts.map(account => (
            <MemberRow
              key={account.accountId}
              account={account}
              showCheckin={pool.checkinSupported}
              deviceSpent={deviceSpent}
              claiming={claimingAccountId === account.accountId}
              models={models}
              rows={rows}
              checked={selected.has(account.accountId)}
              poolEnabled={pool.enabled === true}
              poolModelId={pool.targetModelId ?? ''}
              noTargetModel={pool.targetModelSource === 'none'}
              detail={details?.[account.accountId]}
              onClaim={onClaim}
              onToggle={() => { toggleMember(account.accountId) }}
              onTest={() => { void runSingleTest(account) }}
              t={t}
              // Only Test depends on a target model. Check-in and Delete do not:
              // folding `targetModelSource === 'none'` into this shared flag
              // disabled every row action on panels with no free model, including
              // an otherwise claimable `签到 +100` button (issue #114).
              disabled={busy !== undefined || !writable}
              deleting={deletingIds.has(account.accountId)}
              confirming={confirmingDeleteKey === memberDeleteKey(account.accountId)}
              onArmDelete={() => { setConfirmingDeleteKey(memberDeleteKey(account.accountId)) }}
              onCancelDelete={closeConfirm}
              onConfirmDelete={() => { setConfirmingDeleteKey(undefined); void deleteAccount(account) }}
              canDelete={pool.deleteSupported === true}
              formatNumber={formatNumber}
              relativeAt={relativeAt}
            />
          ))}
          {ghosts.map(ghost => (
            <MemberGhostRow
              key={`ghost:${ghost.accountId}`}
              ghost={ghost}
              showCheckin={pool.checkinSupported}
              checked={selected.has(ghost.accountId)}
              onToggle={() => { toggleMember(ghost.accountId) }}
              t={t}
              disabled={busy !== undefined || !writable}
              deleting={deletingIds.has(ghost.accountId)}
              confirming={confirmingDeleteKey === ghostDeleteKey(ghost.accountId)}
              onArmDelete={() => { setConfirmingDeleteKey(ghostDeleteKey(ghost.accountId)) }}
              onCancelDelete={closeConfirm}
              onConfirmDelete={() => { setConfirmingDeleteKey(undefined); void removeGhost(ghost) }}
              canDelete={writable}
            />
          ))}
        </div>
        {ghosts.length > 0
          ? <p className="dsm-trae-pool-ghost-note" role="status">
              {t('row.poolGhostMembers', { count: ghosts.length, names: ghosts.map(g => g.accountName).join('、') })}
            </p>
          : null}
        {deleteHint?.kind === 'still-signed-in'
          ? <p className="dsm-trae-pool-delete-hint" role="status">
              {t(
                deleteHint.hadCopy ? 'row.poolDeleteStillSigned' : 'row.poolDeleteNoCopy',
                { accountName: deleteHint.accountName },
              )}
            </p>
          : null}
        {deleteHint?.kind === 'app-running'
          ? <p className="dsm-trae-pool-delete-hint dsm-trae-pool-delete-hint-action" role="status">
              {t('row.poolDeleteAppRunning', { accountName: deleteHint.accountName, apps: appLabels(deleteHint.apps) })}
            </p>
          : null}
        {deleteHint?.kind === 'removed-but-signed-in'
          ? <p className="dsm-trae-pool-delete-hint" role="status">
              {t('row.accountDeleteRemovedButStillSignedIn', { accountName: deleteHint.accountName })}
            </p>
          : null}
        {dirty ? <p className="dsm-trae-pool-unsaved" role="status">{t('row.poolUnsavedMembers')}</p> : null}
      </div>

      {/* Settings block: account management, then a subheading and one bordered
          box of label+hint rows with the control on the right — the same shape
          the WorkBuddy card uses, so a reader who knows one card can read the
          other. */}
      <div className="dsm-trae-pool-settings-wrap">
        {/* Account management FIRST — ABOVE the subheading, not under it.

            Everything below that heading is a DRAFT that only takes effect when
            「保存」 is pressed (the note under the heading says exactly that),
            while the transfer buttons apply immediately. A control that acts at
            once must not live inside a block that promises "点保存才生效": a user
            who reads the note first waits for a button that was never needed,
            and one who clicks first is surprised the table changed on its own. */}
        {tools === undefined ? null : <div className="dsm-trae-pool-tools dsm-trae-pool-tools-dashed">{tools}</div>}
        <div className="dsm-trae-pool-head">
          <h3 className="dsm-trae-pool-title">{t('row.poolSettingsTitle')}</h3>
        </div>
        {/* The reference text that used to live here — where the copies live, when
            settings take effect, what Delete does — is gone on purpose: the card
            says the same things where the user meets them (the delete hint names
            the app to quit, the save button carries the "takes effect when you
            save" note), and a folded block of grey prose was one more click
            between the user and the two controls below. */}
        <div className="dsm-trae-pool-settings">
        {/* The 「启用账号池」 switch is NOT here any more: it is the page's mode
            selector and now stands directly under the title (see the mode bar).
            What remains below are the two settings a manual TEST needs, which is
            why they stay reachable with the pool off. */}
        <div className="dsm-trae-pool-set">
          <span className="dsm-trae-pool-set-copy">
            <b>{t('row.poolTargetLabel')}</b>
            <span>{t('row.poolTargetHint')}</span>
          </span>
          <span className="dsm-trae-pool-set-ctl">
          <select
            className="dsm-trae-select"
            aria-label={t('row.poolTargetLabel')}
            value={targetModelId}
            disabled={busy !== undefined || !writable}
            onChange={(e) => { setTargetModelId(e.target.value) }}
          >
            <option value="">{t('row.poolTargetAutoOption')}</option>
            {models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
            {pool.targetModelSource === 'stale' && pool.staleTargetModelId !== undefined
              ? <option value={pool.staleTargetModelId}>{t('row.poolTargetStaleOption', { model: pool.staleTargetModelId })}</option>
              : null}
          </select>
          </span>
        </div>
        {pool.targetModelSource === 'stale'
            ? <div className="dsm-trae-pool-target-stale" role="status">
                <span>{t('row.poolTargetStale', { model: pool.staleTargetModelId ?? '' })}</span>
                <button
                  type="button"
                  className="dsm-btn dsm-btn-outline"
                  disabled={busy !== undefined}
                  onClick={() => { setTargetModelId(''); pushLog('info', t('row.poolLogTargetCleared')) }}
                >
                  {t('row.poolTargetStaleClear')}
                </button>
              </div>
            : null}
          {pool.targetModelSource === 'none'
            ? <p className="dsm-trae-pool-target-none" role="status">{t('row.poolTargetNone')} — {t('row.poolTargetNoneHint')}</p>
            : null}
          {pool.targetModelSource === 'lowest-cost' && pool.targetModelId !== undefined
            ? <p className="dsm-trae-pool-target-none" role="status">{t('row.poolTargetFallbackPaid', { model: pool.targetModelId })}</p>
            : null}

        {probeSupported
          ? <div className="dsm-trae-pool-set">
          <span className="dsm-trae-pool-set-copy">
            <b>{t('row.poolProbeSizeLabel')}</b>
            <span>{t('row.poolProbeSizeHint')}</span>
          </span>
          <span className="dsm-trae-pool-set-ctl">
            <select
              className="dsm-trae-select"
              aria-label={t('row.poolProbeSizeLabel')}
              value={String(probeInputTokens)}
              disabled={busy !== undefined || !writable}
              onChange={(e) => { setProbeInputTokens(Number(e.target.value)) }}
            >
              {PROBE_INPUT_TOKEN_CHOICES.map(choice => (
                <option key={choice} value={String(choice)}>
                  {choice === 0
                    ? t('row.poolProbeSizeDefault')
                    : t('row.poolProbeSizeOption', { wan: choice / 10_000 })}
                </option>
              ))}
            </select>
          </span>
        </div>
          : null}

        {/* The problem, if the last save failed. Inside the box: it belongs to the
            thing that failed to be written. */}
        {saveError === undefined ? null : <p className="dsm-trae-pool-save-error" role="alert">{saveError}</p>}
        </div>

      </div>

      {/* Activity log. ABOVE the save bar, not below it — see the bar's note. */}
      <ActivityLog log={log} t={t} now={now} relativeAt={relativeAt} onClear={() => setLog([])} />

      {/* Save bar: the LAST child of this section, on purpose.
          `position:sticky` is confined to its containing block, so the bar can
          only reach the bottom of the last block that holds it. With the activity
          log rendered after it, that block ended ~80px above the scroll column's
          bottom and the log showed through the gap under the bar — the bar looked
          like it was floating rather than pinned. As the section's last child,
          `bottom:0` finally means "the bottom of the page". */}
      <div className="dsm-trae-pool-save-row">
        <a
          className="dsm-trae-usage-cheer"
          href="https://github.com/zhaov2012/dsh-trae-connect"
          target="_blank"
          rel="noreferrer noopener"
        >
          {t('row.cheer')}
          <span className="dsm-trae-usage-cheer-star" aria-hidden="true">★</span>
        </a>
        <div className="dsm-trae-pool-save-buttons">
          <button type="button" className="dsm-btn dsm-btn-outline" disabled={!dirty || busy !== undefined} onClick={discard}>{t('row.poolDiscard')}</button>
          <button type="button" className="dsm-btn dsm-btn-primary" disabled={!dirty || busy !== undefined} onClick={() => { void save() }}>
            {busy === 'save' ? t('row.poolSaving') : t('row.poolSaved')}
          </button>
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ *
 * Small presentational helpers, kept in this file so the component is *
 * unit-testable without pulling in the whole card.                    *
 * ------------------------------------------------------------------ */

function NoCandidateNotice({ noCandidate, t }: { noCandidate: TraeWebPoolExclusion | 'empty'; t: T }): ReactElement {
  if (noCandidate === 'empty') {
    return (
      <div className="dsm-trae-pool-warning dsm-trae-pool-warning-empty" role="status">
        <span className="dsm-trae-pool-warning-title">{t('row.poolNoCandidateEmpty')}</span>
        <span className="dsm-trae-pool-warning-hint">{t('row.poolNoCandidateEmptyHint')}</span>
      </div>
    )
  }
  return (
    <div className="dsm-trae-pool-warning dsm-trae-pool-warning-unusable" role="status">
      <span className="dsm-trae-pool-warning-title">{t('row.poolNoCandidateUnusable')}</span>
      <span className="dsm-trae-pool-warning-hint">
        {t('row.poolNoCandidateHint')} {exclusionLabel(noCandidate, t)}
      </span>
    </div>
  )
}

function MemberRowHeader({ t, checkinSupported }: { t: T; checkinSupported: boolean }): ReactElement {
  return (
    <div className="dsm-trae-pool-row dsm-trae-pool-row-head" role="row">
      <span className="dsm-trae-pool-col-account">{t('row.poolColumnAccount')}</span>
      <span>{t('row.poolColumnCredits')}</span>
      <span>{t('row.poolColumnProbe')}</span>
      {checkinSupported ? <span>{t('row.poolColumnCheckin')}</span> : null}
      <span />
    </div>
  )
}

interface MemberRowProps {
  account: TraeWebPoolAccount
  /**
   * Whether this table has a check-in column at all.
   *
   * A row must render exactly as many cells as `--dsm-trae-pool-cols` declares:
   * an extra cell does not shrink, it wraps the action buttons onto a second
   * grid line, which is how a five-column row looked on a four-column table.
   */
  showCheckin: boolean
  /**
   * Whether THIS machine already spent today's check-in on ANOTHER account.
   *
   * Derived from the pool's OWN read (see {@link AccountPool}): a row that is
   * not itself claimed must say 「本设备今日已用」 instead of 「未签到」, which
   * would read as "you can still claim this one" right next to a dead button.
   */
  deviceSpent: boolean
  /** This row's claim is in flight — a transient UI state, nothing else. */
  claiming: boolean
  models: readonly TraeWebModel[]
  rows: Readonly<Record<string, TraePoolTestRowView>>
  checked: boolean
  /**
   * Whether the pool is on, which decides whether a `current` row may be tinted
   * as the pool's own pick.
   *
   * With the pool ON the Host answers `current` with the account its ROTATION
   * picked, and falls back to the saved selection when the pool holds no member
   * to pick. Presenting that fallback as the pool's answer claimed a removed
   * account while the notice above the table said "no pool members are selected
   * yet" — two lines contradicting each other on one screen. The tint therefore
   * only names a row that can actually be the rotation's answer.
   */
  poolEnabled: boolean
  /**
   * The pool's saved target model (`''` when it resolves one itself), so the
   * probe cell only reprints a model name when it differs from that choice.
   */
  poolModelId: string
  /**
   * The panel has no model a test could probe with (`targetModelSource ===
   * 'none'). Disables only the Test button; check-in, membership and deletion
   * remain governed by `disabled`.
   */
  noTargetModel?: boolean
  detail?: TraePoolRowDetail | undefined
  onClaim?: ((accountId: string) => void) | undefined
  onToggle: () => void
  onTest: () => void
  t: T
  disabled: boolean
  deleting: boolean
  /** True when THIS row's confirmation bubble is the open one. */
  confirming: boolean
  /** Open this row's confirmation bubble. */
  onArmDelete: () => void
  /** Close the bubble without deleting. */
  onCancelDelete: () => void
  /** The user confirmed inside the bubble: delete. */
  onConfirmDelete: () => void
  canDelete: boolean
  formatNumber: (value: number) => string
  relativeAt: (at: number, now: number, t: T) => string
}

function MemberRow({ account, models, rows, checked, onToggle, onTest, t, disabled, deleting, confirming, onArmDelete, onCancelDelete, onConfirmDelete, canDelete, formatNumber, relativeAt, detail, onClaim, showCheckin, deviceSpent, claiming, poolEnabled, poolModelId, noTargetModel = false }: MemberRowProps): ReactElement {
  /**
   * Whether this row is the one billing the next request — and, with the pool on,
   * whether that claim is the pool's own.
   *
   * `account.current` alone is not enough: with an empty (or fully excluded) pool
   * the Host deliberately falls back to the saved selection, so a removed account
   * stays `current` and the pill would keep announcing it as the pool's pick.
   * A row can only be the rotation's answer while it is a member.
   */
  const isCurrent = account.current === true && (poolEnabled !== true || account.member === true)
  // `reachable:false` means this machine holds neither a copy nor a sign-in.
  // Anything that needs a credential (test, check-in) is a guaranteed failure.
  const hasCopy = account.reachable
  // NON-NEGOTIABLE #7: show General as the number (what chat spends); never
  // rank/display `available` (the wider sum) as "credits".
  const credit = account.generalAvailable
  const excluded = account.excludedBy
  /**
   * The verdict for this row — from the POOL's read, and only from the POOL's
   * read.
   *
   * The rule set is shared with the roster row (`./checkin-verdict.ts`), so the
   * two surfaces cannot disagree about what a cell MEANS; the DATA is not
   * shared, so the pool row never renders an outcome somebody else's read
   * measured (docs/HANDOFF.md:107).
   *
   * Two ways a check-in read can fail, and they are DIFFERENT answers:
   *
   *  - `signInRequired` — the credential was REJECTED upstream (the stored
   *    token expired): the user must sign in again, and nothing can be claimed
   *    until they do;
   *  - `checkinError` — the READ failed for some other reason: there is no
   *    figure for this row, but the credential may still be fine.
   *
   * Both outrank the cached measurement, because the cached figure is what made
   * a dead account claim 「已签到」 for a day it never claimed.
   */
  const signInRequired = account.signInRequired === true
  const checkinError = account.checkinError
  const verdict = checkinVerdict({
    signInRequired,
    readFailedReason: checkinError,
    checkedIn: account.checkedInToday,
    deviceCheckedIn: account.deviceCheckedIn === true,
    deviceSpent,
    enabled: account.checkinEnabled,
    credits: account.checkinCredits,
  })
  const testRow = rows[account.accountId]
  /**
   * Whether the probe column already explains WHY this row is excluded.
   *
   * The exclusion tag and the probe cell are derived from the same verdict, so a
   * row that shows both says 「登录凭据被拒」 twice, six centimetres apart. Keep
   * the tag only for the case the cell cannot cover: no probe to show at all
   * (e.g. a stored member whose last test predates this session).
   */
  const probeOnScreen = testRow !== undefined || account.probe !== undefined

  return (
    <div className={`dsm-trae-pool-row${isCurrent ? ' dsm-trae-pool-row-current' : ''}`} role="row" data-account-id={account.accountId}>
      {/* Account: draft checkbox + status dot + current badge + in-pool tag + exclusion. */}
      <div className="dsm-trae-pool-account">
        <label className="dsm-trae-pool-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={onToggle}
            aria-label={t('row.poolSelectAria', { accountName: account.accountName })}
          />
        </label>
        <span className="dsm-trae-pool-account-name">
          {/* A row with no local copy must not get the healthy green dot: the
              dot is the first thing scanned, and green next to 「本机无副本」
              is a contradiction the label cannot undo. */}
          <span className={`dsm-trae-pool-dot dsm-trae-pool-dot-${account.reachable === false ? 'ghost' : excluded ? 'excluded' : 'ok'}`} aria-hidden="true" />
          {/* A row whose name never got measured (a member saved before the
              plugin recorded names) must NOT render as an empty cell: the id is
              the only handle the user has on it, and a blank row reads as a
              broken copy rather than as a stale member to delete. */}
          <b>{account.accountName !== '' ? account.accountName : account.accountId}</b>
          {/* edition · credential source, and the countdown that ends automatic
              renewal. Both used to live in the roster table this section
              replaces, so leaving them out would have been a silent loss of the
              only warning that a token is about to die. */}
          {detail?.meta === undefined ? null : <span className="dsm-trae-pool-meta">{detail.meta}</span>}
          {detail?.warn === undefined
            ? null
            : <span className={`dsm-trae-pool-warn-tag dsm-trae-pool-warn-tag-${detail.warnTone ?? 'soon'}`} role="status">{detail.warn}</span>}
        </span>
        <span className="dsm-trae-pool-account-tags">
          {/* 「派单中」 is NOT here any more. It used to share this line with
              「未入池」, and the pair is self-contradictory by construction: an
              account can be billing right now (the Host fell back to the saved
              selection) while not being a rotation member. The same line also
              sits under a count of 「已选 0 / 1」, which made a correct state read
              as a bug. Who bills is now answered ONCE, in the header, with a
              one-line note under the mode bar for the case the two disagree; the
              row keeps the membership in words, and `isCurrent` still tints it
              so the billing row stays findable at a glance. */}
          {/* Membership is stated in WORDS on every row, and it follows the
              DRAFT (the checkbox), never the saved list: an unchecked row that
              still says 「已在池中」 is the one contradiction a user cannot
              resolve. It is also what makes an unselected row look different
              from a selected one at a glance — a tick alone is 13 pixels of
              difference in a five-column table. */}
          <span className={checked ? 'dsm-trae-pool-member' : 'dsm-trae-pool-not-member'}>
            {checked ? t('row.poolMember') : t('row.poolNotMember')}
          </span>
          {account.reachable === false
            ? <span className="dsm-trae-pool-tag dsm-trae-pool-tag-ghost" role="status">{t('row.poolNoCopyTag')}</span>
            : null}
          {excluded && !probeOnScreen
            ? <span className="dsm-trae-pool-tag dsm-trae-pool-tag-excluded">{exclusionLabel(excluded, t)}</span>
            : null}
          {/* A lapsed access token explains the empty credit cell: the balance
              is not zero, it is unreadable until the user signs in again. */}
          {account.tokenExpired === true && excluded !== 'credential-rejected'
            ? <span className="dsm-trae-pool-warn-tag dsm-trae-pool-warn-tag-lapsed">{t('row.poolTokenExpired')}</span>
            : null}
        </span>
        {/* Absolute time of the last probe. The model cell says how long ago;
            this says when, which is what people compare across rows. */}
        {account.probe?.atMs === undefined
          ? null
          : <span className="dsm-trae-pool-account-note">{t('row.poolProbeAt', { when: shortWhen(account.probe.atMs) })}</span>}
      </div>

      {/* Credit: the General bucket. Work is only a hint (never shown as the number). */}
      {/* The column header already says 「通用积分」, so repeating 「通用」 under
          every number was the same word twice in one cell. Clicking the number
          opens the package breakdown — grouped by bucket so the figure in this
          cell can be traced to the General packs that actually make it up. */}
      <div className="dsm-trae-pool-credit">
        <CreditDetailButton
          t={t}
          accountName={account.accountName !== '' ? account.accountName : account.accountId}
          credit={credit}
          packs={account.creditPacks}
        />
        {credit === undefined || account.nearestExpiryMs === undefined
          ? null
          : <span className="dsm-trae-pool-credit-meta">{t('row.poolCreditExpiry', { when: shortDate(account.nearestExpiryMs) })}</span>}
      </div>

      {/* Probe result. */}
      <div className="dsm-trae-pool-probe">
        {testRow !== undefined
          ? <ProbeResult outcome={testRow.outcome} modelId={testRow.modelId} atMs={undefined} source={undefined} t={t} relativeAt={relativeAt} now={Date.now()} detail={testRow.detail} poolModelId={poolModelId} />
          : account.probe !== undefined
            ? <ProbeResult outcome={account.probe.outcome} modelId={account.probe.modelId} atMs={account.probe.atMs} source={account.probe.source} t={t} relativeAt={relativeAt} now={Date.now()} detail={account.probe.message} poolModelId={poolModelId} />
            : <span className="dsm-trae-pool-probe-none">{t('row.poolNeverTested')}</span>}
      </div>

      {/* Check-in column (only when the panel supports it). */}
      {showCheckin ? <div className="dsm-trae-pool-checkin">
        <span
          className={`dsm-trae-pool-checkin-state dsm-trae-pool-checkin-${verdict.tone}`}
          title={verdict.title}
        >
          {t(verdict.stateKey)}
        </span>
        {/* Only an ACTION belongs here, and the VERDICT decides whether one
            does. The row is judged by the pool's own read: a cell that says
            「读取失败」 may not offer a control that implies a figure we do not
            have (docs/HANDOFF.md:107). */}
        {/* A row with no local copy gets no button either: without a credential
            the click could only be refused. */}
        {verdict.showButton && onClaim !== undefined && account.reachable !== false
          ? <button
              type="button"
              className="dsm-btn dsm-btn-outline dsm-trae-pool-claim"
              disabled={verdict.buttonDisabled || claiming || disabled}
              title={t(verdict.buttonTitleKey, verdict.buttonTitleParams)}
              onClick={() => { onClaim(account.accountId) }}
            >
              {claiming ? t('row.checkinClaiming') : t(verdict.buttonKey, verdict.buttonParams)}
            </button>
          : null}
      </div> : null}

      {/* Row actions: Test / Delete. */}
      {/* Delete is the ONE destructive action on a row: it erases this plugin's
          OWN credential copy (Trae's desktop login is left alone). There is no
          separate 「移除」 any more — a second, softer removal that only edited the
          membership draft was a fork in the road the user could not read, and it
          was the one they kept reporting as broken. */}
      <div className="dsm-trae-pool-row-actions">
        {/* A row with no local copy has nothing to test: the Host answers
            「no stored credential for this account」, which the card renders as
            「登录凭据被拒」 — a rejection that never happened. Disable the button
            and say why instead of offering an action that can only fail. */}
        <button
          type="button"
          className="dsm-btn dsm-btn-outline"
          disabled={disabled || hasCopy === false || noTargetModel}
          title={hasCopy === false ? t('row.poolNoCopyTestHint') : (noTargetModel ? t('row.poolTargetNoneHint') : undefined)}
          onClick={onTest}
        >{t('row.poolRowTest')}</button>
        {/* A Host that cannot delete (legacy, no deleteAccountOf) must not render
            a button whose only outcome is a 503; `canDelete` mirrors that.
            The button only ARMS the confirmation bubble: deleting an account
            erases its credential copy AND signs it out of the Trae app, which
            is too much to do on one click in a column of similar buttons. */}
        {canDelete
          ? <DeleteConfirm
              accountName={account.accountName}
              caption={deleting ? t('row.poolRowDeleting') : t('row.poolRowDelete')}
              ariaLabel={t('row.poolRowDeleteAria', { accountName: account.accountName })}
              disabled={disabled}
              deleting={deleting}
              open={confirming}
              onOpen={onArmDelete}
              onClose={onCancelDelete}
              onConfirm={onConfirmDelete}
              t={t}
            />
          : null}
      </div>
    </div>
  )
}

interface MemberGhostRowProps {
  ghost: { accountId: string; accountName: string }
  /** Same rule as {@link MemberRowProps.showCheckin}: cell count must match the columns. */
  showCheckin: boolean
  checked: boolean
  onToggle: () => void
  t: T
  disabled: boolean
  deleting: boolean
  /** True when THIS row's confirmation bubble is the open one. */
  confirming: boolean
  /** Open this row's confirmation bubble. */
  onArmDelete: () => void
  /** Close the bubble without deleting. */
  onCancelDelete: () => void
  /** The user confirmed inside the bubble: delete. */
  onConfirmDelete: () => void
  canDelete: boolean
}

function MemberGhostRow({ ghost, checked, onToggle, t, disabled, deleting, confirming, onArmDelete, onCancelDelete, onConfirmDelete, canDelete, showCheckin }: MemberGhostRowProps): ReactElement {
  return (
    <div className="dsm-trae-pool-row dsm-trae-pool-row-ghost" role="row" data-account-id={ghost.accountId}>
      <div className="dsm-trae-pool-account">
        <label className="dsm-trae-pool-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={onToggle}
            aria-label={t('row.poolSelectAria', { accountName: ghost.accountName })}
          />
        </label>
        <span className="dsm-trae-pool-account-name">
          <span className="dsm-trae-pool-dot dsm-trae-pool-dot-ghost" aria-hidden="true" />
          {ghost.accountName}
        </span>
        <span className="dsm-trae-pool-account-tags">
          <span className={checked ? 'dsm-trae-pool-member' : 'dsm-trae-pool-not-member'}>
            {checked ? t('row.poolMember') : t('row.poolNotMember')}
          </span>
          <span className="dsm-trae-pool-tag dsm-trae-pool-tag-ghost">{t('row.poolExcludedUnusable')}</span>
        </span>
      </div>
      {/* A ghost has no live credit / probe — deleting it (or the stale
          membership that keeps it here) is the point. */}
      <div className="dsm-trae-pool-credit"><span className="dsm-trae-pool-credit-num">{t('row.poolCreditNone')}</span></div>
      <div className="dsm-trae-pool-probe"><span className="dsm-trae-pool-probe-none">{t('row.poolNeverTested')}</span></div>
      {showCheckin
        ? <div className="dsm-trae-pool-checkin"><span className="dsm-trae-pool-checkin-state dsm-trae-pool-checkin-unknown">{t('row.poolCheckinUnknown')}</span></div>
        : null}
      <div className="dsm-trae-pool-row-actions">
        {canDelete
          ? <DeleteConfirm
              accountName={ghost.accountName}
              caption={deleting ? t('row.poolRowDeleting') : t('row.poolRowDelete')}
              ariaLabel={t('row.poolGhostRemoveAria', { accountName: ghost.accountName })}
              question={t('row.poolGhostRemoveConfirm', { accountName: ghost.accountName })}
              disabled={disabled}
              deleting={deleting}
              open={confirming}
              onOpen={onArmDelete}
              onClose={onCancelDelete}
              onConfirm={onConfirmDelete}
              t={t}
            />
          : null}
      </div>
    </div>
  )
}

interface ProbeResultProps {
  outcome: TraeWebPoolOutcome
  modelId?: string | undefined
  atMs?: number | undefined
  source?: 'test-batch' | 'live-request' | undefined
  detail?: string | undefined
  /**
   * The pool's SAVED target model (`pool.targetModelId`), or `''` when the pool
   * resolves one itself.
   *
   * The model used to be reprinted under every row unconditionally, which made
   * the same name appear three times on one screen: on the 「目标测速模型」
   * control, in the column header, and again here. The header no longer claims
   * to name a model (it says 「状态」), and this line now speaks only when it has
   * something the other two do not: the probe ran against a DIFFERENT model than
   * the pool is set to — the case that looks like a bug and is not.
   */
  poolModelId: string
  t: T
  relativeAt: (at: number, now: number, t: T) => string
  now: number
}

function ProbeResult({ outcome, modelId, atMs, source, detail, poolModelId, t, relativeAt, now }: ProbeResultProps): ReactElement {
  const tone = outcome === 'ok' ? 'ok' : 'warn'
  // A 4011 detail left over on an older host (or a non-excluding rate limit)
  // reads as `authentication: {"code":4011,"message":"access_rejected ..."}`.
  // Showing that raw body next to 「被限流」 makes users think the account is
  // broken even after its cooldown elapsed; suppress the raw body and let the
  // status label speak. Real diagnosis stays in the stored record.
  const visibleDetail = detail !== undefined && /4011|access_rejected/i.test(detail) ? undefined : detail
  // Compared against the SAVED resolution, not the draft: a model the user is
  // merely considering must not make every row suddenly reprint its id.
  const modelDiffers = modelId !== undefined && modelId !== poolModelId
  const sourceLabel = source === undefined ? '' : probeSourceLabel(source, t)
  return (
    <div className="dsm-trae-pool-probe-cell">
      <span className={`dsm-trae-pool-probe-outcome dsm-trae-pool-probe-${tone}`}>
        <span className="dsm-trae-pool-dot dsm-trae-pool-dot-ok" aria-hidden="true" />
        {outcomeLabel(outcome, t)}
      </span>
      {atMs === undefined
        ? null
        : <span className="dsm-trae-pool-probe-meta">{t('row.poolProbeMeasured', { when: relativeAt(atMs, now, t) })}</span>}
      {modelDiffers
        ? <span className="dsm-trae-pool-probe-meta">
            {t('row.poolProbeModel', { model: modelId })}
            {sourceLabel === '' ? '' : ` · ${sourceLabel}`}
          </span>
        : sourceLabel === ''
          ? null
          : <span className="dsm-trae-pool-probe-meta">{sourceLabel}</span>}
      {visibleDetail !== undefined && visibleDetail !== '' ? <span className="dsm-trae-pool-probe-detail">{visibleDetail}</span> : null}
    </div>
  )
}

interface ActivityLogProps {
  log: LogEntry[]
  t: T
  now: number
  relativeAt: (at: number, now: number, t: T) => string
  onClear: () => void
}

function ActivityLog({ log, t, now, relativeAt, onClear }: ActivityLogProps): ReactElement {
  return (
    <div className="dsm-trae-pool-log">
      <div className="dsm-trae-pool-log-head">
        <h4 className="dsm-trae-pool-subtitle">{t('row.poolLogTitle')}</h4>
        {log.length > 0 ? <button type="button" className="dsm-btn dsm-btn-outline" onClick={onClear}>{t('row.poolLogClear')}</button> : null}
      </div>
      {log.length === 0
        ? <p className="dsm-trae-pool-log-empty">{t('row.poolLogEmpty')}</p>
        : <ol className="dsm-trae-pool-log-list">
            {log.map(entry => (
              <li key={entry.id} className={`dsm-trae-pool-log-item dsm-trae-pool-log-${entry.tone}`}>
                <span className="dsm-trae-pool-log-text">{entry.text}</span>
              </li>
            ))}
          </ol>}
    </div>
  )
}
