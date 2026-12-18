// @vitest-environment jsdom
/**
 * The card's account row carries ONE figure: the account's CN balance.
 *
 * WHY THIS FILE EXISTS — read before deleting or weakening it:
 * it used to pin the international (`ai`) subscription verdict. That whole
 * surface is gone from this fork: `TRAE_PANELS` is `['cn']`, the ai document is
 * never built, and `TraeWebAccountState.payStatus` is never populated by any
 * Host code path. A spec that kept rendering an ai roster would have been
 * asserting on a tab the card no longer draws — it failed for that reason, not
 * because a figure regressed.
 *
 * What is still worth holding is the row's own contract, which the removal made
 * easier to state: the 额度 cell shows the balance read through the
 * region-scoped per-account status route, a failed read leaves the row in place
 * without a figure, and NO subscription verdict may reappear beside it. The last
 * one is a guard rather than a description: `row.subscribed` / `row.noPackage` /
 * `row.planTier` are keys a plan-verdict renderer used to emit, and a second
 * renderer of one value is exactly what drifted in issue #19.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  IconChevronDownOutline14: () => null,
}))

import { TraeUsageCard } from '../src/client/TraeUsageCard.tsx'
import { TRAE_ACCOUNT_STATUS_PATH, TRAE_USAGE_PATH, withTraeRegion } from '../src/status-paths.ts'
import type { TraeSettingsKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const t = ((key: TraeSettingsKey, params?: Record<string, unknown>) =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`) as never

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

const CN_ACCOUNT = {
  id: 'account-1',
  accountName: 'demo-user',
  edition: 'cn',
  region: 'cn',
  source: 'desktop',
  tokenExpiresAtMs: Date.now() + 3_600_000,
  selected: true,
}

/** One signed-in CN document carrying the roster whose row holds the balance. */
function usageDocument(overrides: Record<string, unknown> = {}) {
  return {
    status: 'signed-in',
    accountId: 'account-1',
    accountName: 'demo-user',
    tokenExpiresAtMs: Date.now() + 3_600_000,
    region: 'cn',
    enabled: true,
    accounts: [CN_ACCOUNT],
    models: [],
    enabledModelIds: [],
    credits: { total: 7500, consumed: 5_879.63, available: 1_620.37, workAvailable: 0, generalAvailable: 20.37, accounts: [] },
    ...overrides,
  }
}

/**
 * Stub the card's routes. `status` is what the per-account status route answers;
 * a number makes it FAIL with that HTTP status instead.
 */
function stubFetch(document: Record<string, unknown>, status: Record<string, unknown> | number = 200): { readUrls: string[] } {
  const readUrls: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = String(input)
    if (url.startsWith(TRAE_ACCOUNT_STATUS_PATH)) {
      readUrls.push(url)
      if (typeof status === 'number') return new Response(JSON.stringify({ error: 'gateway' }), { status })
      return new Response(JSON.stringify(status), { status: 200 })
    }
    if (url.startsWith(TRAE_USAGE_PATH)) return new Response(JSON.stringify(document), { status: 200 })
    throw new Error(`unexpected fetch: ${url}`)
  })
  return { readUrls }
}

/** Render the card expanded and wait for the account row to exist. */
async function renderOpen(): Promise<void> {
  const { scope } = makeScope()
  render(<TraeUsageCard t={t} settingsScope={scope as never} />)
  fireEvent.click(screen.getByRole('button', { name: /row\.title/ }))
  await waitFor(() => { expect(screen.getByText('demo-user')).toBeTruthy() })
}

/** The account block, so its figures are never confused with the model block's. */
function accountBlock(): HTMLElement {
  return screen.getByRole('region', { name: 'row.accountsTitle' })
}

/**
 * One account row, by the account name it renders.
 *
 * The row is a grid `div[role=row]`, not a `<li>`: the account block is a TABLE
 * (header row + one grid row per account) whose fixed tracks are what stop the
 * columns drifting with their own content.
 */
function accountRow(name: string): HTMLElement {
  return within(accountBlock()).getByText(name).closest('.dsm-trae-account-row') as HTMLElement
}

/** Every plan-verdict key a removed subscription renderer used to emit. */
const SUBSCRIPTION_KEYS = [
  'row.subscribed',
  'row.noPackage',
  'row.planTier',
  'row.subscriptionLabel',
  'row.payStatusUnknown',
  'row.payStatusError',
]

describe('the CN account row carries the balance and no subscription verdict', () => {
  it('renders the balance the status route reports for that account', async () => {
    stubFetch(usageDocument(), { id: 'account-1', credits: { generalAvailable: 42.5 } })
    await renderOpen()

    // The 额度 cell names the account's OWN spendable figure. `formatNumber`
    // renders whole credits (no fraction digits), so 42.5 lands as "43" — the
    // assertion follows the formatter rather than inventing a decimal the card
    // never shows.
    await waitFor(() => { expect(accountRow('demo-user').textContent).toContain('row.accountBalance') })
    expect(accountRow('demo-user').textContent).toContain('43')
    for (const key of SUBSCRIPTION_KEYS) expect(within(accountRow('demo-user')).queryByText(key)).toBeNull()
  })

  it('reads the balance through the region-scoped per-account status route', async () => {
    const host = stubFetch(usageDocument(), { id: 'account-1', credits: { generalAvailable: 1 } })
    await renderOpen()

    // One row, one read — and the read is scoped to cn like every other route on
    // this card, so a stored ai credential can never answer for a CN row.
    await waitFor(() => { expect(host.readUrls.length).toBe(1) })
    expect(host.readUrls[0]).toContain(withTraeRegion(TRAE_ACCOUNT_STATUS_PATH, 'cn') + '&accountId=account-1')
  })

  it('keeps the row without a figure when the status read fails', async () => {
    // A failed read must not remove the row or the switch: the account is still
    // there and still selectable, it simply has no figure. `rowValue` renders
    // NOTHING rather than a dash or a placeholder.
    stubFetch(usageDocument(), 500)
    await renderOpen()

    await waitFor(() => { expect(accountRow('demo-user')).toBeTruthy() })
    expect(accountRow('demo-user').textContent).not.toContain('row.accountBalance')
    for (const key of SUBSCRIPTION_KEYS) expect(within(accountRow('demo-user')).queryByText(key)).toBeNull()
  })
})
