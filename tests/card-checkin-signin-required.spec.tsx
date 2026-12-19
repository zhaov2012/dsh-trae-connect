// @vitest-environment jsdom
/**
 * The daily check-in cell must tell the TRUTH about a dead credential.
 *
 * WHY THIS FILE EXISTS — read before deleting or weakening it:
 * when the stored Trae credential has expired, the upstream refuses it (HTTP
 * 401) and the pool row kept rendering the LAST cached measurement, so a dead
 * account still said 「已签到」. The claim button was offered next to it in a
 * greyed-out state that never said WHY it could not work.
 *
 * Two facts have to reach the row instead of the stale cache, and they are
 * DIFFERENT answers, so they are pinned separately:
 *  1. `signInRequired` — the credential was rejected upstream. The user must
 *     sign in again, and a claim that cannot work must not be offered;
 *  2. `checkinError` — the READ failed for some other reason. There is no
 *     figure for this row, but the credential may still be fine, so the claim
 *     must STAY available.
 *
 * The card's own view is covered too: a dead credential is not "usable", and
 * no 签到 button may be offered for it.
 *
 * Every identifier here is fake (`acct-1`, `demo-user`, `demo-second`,
 * `demo-third`): the repo's privacy guard fails on real account data.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Primitives ships browser-only CSS modules (shiki, `anser`, `*.module.css`) that
// jsdom cannot transform. Stub the one icon the card needs, wholesale.
vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  IconChevronDownOutline14: () => null,
}))

import * as React from 'react'
import type { ReactElement } from 'react'
import { AccountPool } from '../src/client/AccountPool.tsx'
import type { TraePoolRowClaim } from '../src/client/AccountPool.tsx'
import { TraeUsageCard } from '../src/client/TraeUsageCard.tsx'
import { TRAE_CARD_CSS } from '../src/client/styles.ts'
import { TRAE_ACCOUNT_STATUS_PATH, TRAE_CHECKIN_PATH, TRAE_USAGE_PATH } from '../src/status-paths.ts'
import type { TraeSettingsKey } from '../src/client/locales.ts'
import { en, zh } from '../src/client/locales.ts'
import type { TraeWebPool, TraeWebPoolAccount, TraeWebModel } from '../src/status-paths.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The shipped copy of one locale key, in the language the row is rendered in. */
const enTable = new Map<string, string>(Object.entries(en))
const zhTable = new Map<string, string>(Object.entries(zh))

/** The Chinese copy, so the assertions read exactly what the user reads. */
const tZh = ((key: TraeSettingsKey) => zhTable.get(key) ?? key) as (
  key: TraeSettingsKey, params?: Record<string, unknown>
) => string

/** Fake translator for the card: renders the key (or key:params). */
const tKey = ((key: TraeSettingsKey, params?: Record<string, unknown>) =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`) as never

/** A settings scope over a mutable document; the card only reads it here. */
function makeScope(initial: Record<string, unknown> = {}, writable = true) {
  let value: Record<string, unknown> = structuredClone(initial)
  const listeners = new Set<() => void>()
  return {
    scope: {
      getSnapshot: () => ({ status: 'ready', value, writable }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      set: async (field: string, next: unknown) => {
        value = { ...value, [field]: structuredClone(next) }
        for (const listener of listeners) listener()
      },
    },
  }
}

/**
 * The `regions` write target the card reads its pool PREFS from: a per-panel
 * (`cn`) slot holding `pool`.
 */
function regionsOf(cnSlotPool: { enabled?: boolean; memberAccountIds?: string[] }): Record<string, unknown> {
  return {
    regions: {
      cn: { pool: cnSlotPool },
      ai: {},
      enterprise: {},
    },
  }
}

const MODELS: TraeWebModel[] = [
  { id: 'free-1', name: 'Free Model' },
]

/**
 * One pool row's account, with the Host's verdict about the credential.
 *
 * Typed locally so this file compiles BEFORE the server side lands the two
 * fields on `TraeWebPoolAccount` — the client must not wait for it.
 */
type PoolAccount = TraeWebPoolAccount & {
  signInRequired?: boolean
  checkinError?: string
}

/**
 * The credential was rejected upstream: the user must sign in again.
 *
 * It still carries the LAST cached measurement (`checkedInToday: true`) — that
 * stale figure is exactly what used to be shown as 「已签到」 for an account
 * that can no longer sign in.
 */
const DEAD: PoolAccount = {
  accountId: 'acct-1',
  accountName: 'demo-user',
  current: false,
  member: true,
  reachable: true,
  generalAvailable: 12,
  workAvailable: 3,
  checkedInToday: true,
  signInRequired: true,
}

/**
 * The READ failed for some other reason: no figure for this row, but the
 * credential may still be fine, so the claim must stay available.
 */
const FAILED_READ: PoolAccount = {
  accountId: 'acct-2',
  accountName: 'demo-second',
  current: false,
  member: true,
  reachable: true,
  generalAvailable: 20,
  workAvailable: 1,
  checkedInToday: true,
  checkinError: 'upstream refused the read',
}

/** A healthy account that already claimed today. */
const HEALTHY: PoolAccount = {
  accountId: 'acct-3',
  accountName: 'demo-third',
  current: false,
  member: true,
  reachable: true,
  generalAvailable: 30,
  workAvailable: 8,
  checkedInToday: true,
}

/**
 * The per-row claim views the card hands to the pool.
 *
 * The DEAD row's claim is still `claimable: true` — that is the view the card
 * used to derive, so the POOL row has to refuse it on its own. The HEALTHY row
 * is already claimed, so the card would not offer a claim for it at all.
 */
const CLAIMS: Record<string, TraePoolRowClaim> = {
  'acct-1': { label: '签到', disabled: false, busy: false, claimable: true },
  'acct-2': { label: '签到', disabled: false, busy: false, claimable: true },
  'acct-3': { label: '签到', disabled: false, busy: false, claimable: false },
}

/** The pool document under test: three rows, one per answer. */
function poolDoc(accounts: readonly PoolAccount[]): TraeWebPool {
  return {
    enabled: true,
    checkinSupported: true,
    deleteSupported: false,
    targetModelSource: 'preferred',
    probeInputTokens: 0,
    memberAccountIds: accounts.map(account => account.accountId),
    effectiveMemberAccountIds: accounts.map(account => account.accountId),
    memberNames: {},
    accounts,
  }
}

/** Render the pool, with the claims the card would hand it. */
function renderPool(accounts: readonly PoolAccount[]): void {
  const { scope } = makeScope(regionsOf({ enabled: true, memberAccountIds: accounts.map(account => account.accountId) }))
  render(
    <AccountPool
      panel="cn"
      pool={poolDoc(accounts)}
      models={MODELS}
      t={tZh}
      settingsScope={scope as never}
      claims={CLAIMS}
      onClaim={() => {}}
    />,
  )
}

/** The pool section, so row queries never bleed into other markup. */
function poolSection(): HTMLElement {
  return screen.getByRole('region', { name: zhTable.get('row.poolTitle') as string })
}

/** A member row by account name; rows are `div[role=row]` from the table. */
function poolRow(name: string): HTMLElement {
  return within(poolSection()).getByText(name).closest('.dsm-trae-pool-row') as HTMLElement
}

// --- the card's own roster view -------------------------------------------------

const ACCOUNT = { id: 'account-1', accountName: 'demo-user', edition: 'cn', region: 'cn', source: 'desktop', tokenExpiresAtMs: Date.now() + 3_600_000, selected: true }

/** One signed-in CN document carrying the roster whose row holds the check-in control. */
function usageDocument(overrides: Record<string, unknown> = {}) {
  return {
    status: 'signed-in',
    accountId: 'account-1',
    accountName: 'demo-user',
    tokenExpiresAtMs: Date.now() + 3_600_000,
    region: 'cn',
    enabled: true,
    accounts: [ACCOUNT],
    models: [],
    enabledModelIds: [],
    credits: { total: 7500, consumed: 5879.63, available: 1620.37, workAvailable: 0, generalAvailable: 20.37, accounts: [] },
    ...overrides,
  }
}

/** Stub fetch for the card's three route families and record what was requested. */
function stubFetch(
  document: Record<string, unknown>,
  accountStatus?: Record<string, unknown> | ((accountId: string) => Record<string, unknown>),
  claimAnswer: { status?: number; body?: unknown } = {},
): { calls: { url: string; method: string; body?: string }[] } {
  const calls: { url: string; method: string; body?: string }[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET', ...init?.method === 'POST' ? { body: String(init.body ?? '') } : {} })
    if (url.startsWith(TRAE_CHECKIN_PATH)) {
      return new Response(JSON.stringify(claimAnswer.body ?? { claimed: true, alreadyCheckedIn: false, code: 0, checkin: {} }), {
        status: claimAnswer.status ?? 200,
      })
    }
    if (url.startsWith(TRAE_ACCOUNT_STATUS_PATH)) {
      const asked = new URL(url, 'http://local').searchParams.get('accountId') ?? 'account-1'
      const answer = typeof accountStatus === 'function' ? accountStatus(asked) : accountStatus ?? { id: 'account-1' }
      return new Response(JSON.stringify(answer), { status: 200 })
    }
    if (url.startsWith(TRAE_USAGE_PATH)) return new Response(JSON.stringify(document), { status: 200 })
    throw new Error(`unexpected fetch: ${url}`)
  })
  return { calls }
}

/** Render the card already expanded, so the usage route fires immediately. */
async function renderOpen(scope: unknown): Promise<void> {
  render(<TraeUsageCard t={tKey} settingsScope={scope as never} />)
  fireEvent.click(screen.getByRole('button', { name: /row\.title/ }))
  await waitFor(() => { expect(screen.getByText('demo-user')).toBeTruthy() })
}

/** The account block, so its buttons are never confused with the model block's. */
function accountBlock(): HTMLElement {
  return screen.getByRole('region', { name: 'row.accountsTitle' })
}

/** One account row, by the account name it renders. */
function accountRow(name: string): HTMLElement {
  return within(accountBlock()).getByText(name).closest('.dsm-trae-account-row') as HTMLElement
}

describe('the pool row of a dead credential', () => {
  it('says the user must sign in again, and offers no claim that cannot work', () => {
    renderPool([DEAD, FAILED_READ, HEALTHY])
    const row = poolRow('demo-user')

    expect(within(row).getByText('需重新登录')).toBeTruthy()
    // The stale cached measurement must not survive a dead credential: it is
    // the very thing that made the row lie.
    expect(within(row).queryByText('已签到')).toBeNull()
    // And the claim button must be gone — nothing could honour it.
    expect(within(row).queryByRole('button', { name: '签到' })).toBeNull()
    // The state carries its own modifier class, so the row can be told apart
    // from a read that simply has no figure yet.
    expect(row.querySelector('.dsm-trae-pool-checkin-signin')).toBeTruthy()
  })

  it('says the read failed, drops the stale figure, and keeps the claim', () => {
    renderPool([DEAD, FAILED_READ, HEALTHY])
    const row = poolRow('demo-second')

    expect(within(row).getByText('读取失败')).toBeTruthy()
    expect(within(row).queryByText('已签到')).toBeNull()
    // The reason is hoverable, so the user can tell WHICH read failed.
    expect(within(row).getByText('读取失败').getAttribute('title')).toBe('upstream refused the read')
    // A failed READ is not a dead credential: the claim stays, and stays live.
    const claim = within(row).getByRole('button', { name: '签到' }) as HTMLButtonElement
    expect(claim.disabled).toBe(false)
  })

  it('leaves a healthy row alone', () => {
    renderPool([DEAD, FAILED_READ, HEALTHY])
    const row = poolRow('demo-third')

    expect(within(row).getByText('已签到')).toBeTruthy()
    expect(within(row).queryByRole('button', { name: '签到' })).toBeNull()
  })
})

describe('the card roster of a dead credential', () => {
  it('offers no check-in button for a credential that must be signed in again', async () => {
    // The per-account status is the row's own truth: the upstream rejected the
    // credential, so there is no check-in to claim and no button to click.
    const { calls } = stubFetch(usageDocument(), { id: 'account-1', signInRequired: true })
    const { scope } = makeScope()
    await renderOpen(scope)

    // The roster rides along with the usage document; the row's own status
    // lands in a SECOND round trip, so wait for that request before asking
    // what the row shows.
    await waitFor(() => { expect(calls.some(call => call.url.startsWith(TRAE_ACCOUNT_STATUS_PATH))).toBe(true) })
    const row = accountRow('demo-user')
    await waitFor(() => { expect(within(row).queryByRole('button', { name: /row\.checkin/ })).toBeNull() })
  })
})

describe('the roster row of a dead credential', () => {
  it('says the user must sign in again instead of an outcome nobody measured', async () => {
    // The roster rides on the per-account status, which is the row's own truth:
    // the upstream refused the credential, so there is no check-in to claim.
    const { calls } = stubFetch(usageDocument(), { id: 'account-1', signInRequired: true })
    const { scope } = makeScope()
    await renderOpen(scope)

    await waitFor(() => { expect(calls.some(call => call.url.startsWith(TRAE_ACCOUNT_STATUS_PATH))).toBe(true) })
    const row = accountRow('demo-user')
    await waitFor(() => { expect(within(row).getByText('row.checkinSignInRequired')).toBeTruthy() })
    // The row used to claim that this device had already spent today's
    // check-in — an outcome nobody measured for a credential that is refused.
    expect(within(row).queryByText('row.poolDeviceUsed')).toBeNull()
    expect(within(row).queryByText('row.poolCheckedIn')).toBeNull()
    // And no control that could only be refused.
    expect(within(row).queryByRole('button', { name: /row\.checkin/ })).toBeNull()
  })

  it('says the read failed instead of offering a dead check-in button', async () => {
    // A failed READ is not a dead credential, but the row has no figure either:
    // the button it used to offer was already disabled, so saying WHY is
    // strictly more useful than a greyed control that explains nothing.
    const { calls } = stubFetch(usageDocument(), { id: 'account-1', checkinError: 'upstream refused the read' })
    const { scope } = makeScope()
    await renderOpen(scope)

    await waitFor(() => { expect(calls.some(call => call.url.startsWith(TRAE_ACCOUNT_STATUS_PATH))).toBe(true) })
    const row = accountRow('demo-user')
    await waitFor(() => { expect(within(row).getByText('row.poolCheckinUnavailable')).toBeTruthy() })
    expect(within(row).queryByRole('button', { name: /row\.checkin/ })).toBeNull()
  })
})

describe('the new locale keys', () => {
  it('ships in both languages', () => {
    expect(enTable.get('row.checkinSignInRequired')).toBe('Sign in again')
    expect(zhTable.get('row.checkinSignInRequired')).toBe('需重新登录')
    expect(enTable.get('row.poolCheckinUnavailable')).toBe('Unavailable')
    expect(zhTable.get('row.poolCheckinUnavailable')).toBe('读取失败')
  })

  it('styles the sign-in-required state next to the unknown one', () => {
    expect(TRAE_CARD_CSS).toContain('.dsm-trae-pool-checkin-signin')
  })
})
