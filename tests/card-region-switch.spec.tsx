// @vitest-environment jsdom
/**
 * Guard: the provider on/off switch is GONE (CN-only fork).
 *
 * This file used to test issue #11's checkbox in the capabilities section.
 * The fork now serves ONLY Trae CN by default, so asking the user to enable
 * "启用国内版模型" offers a choice that does not exist and lets a stale
 * `enabled: false` hide the provider.
 *
 * What is kept under test (driven through the SHIPPED `TraeUsageCard`):
 *  1. The switch never renders — not in accounts, not in capabilities, not on
 *     the signed-out screen — and neither does the "provider off" notice.
 *  2. Even a stored `enabled: false` (plain object or DSH 0.1.7 live reference)
 *     never renders the off notice, and saving the model catalog writes
 *     `enabled: true` rather than carrying the old flag forward.
 *  3. The card's own container modes (`view="page"`, collapsed default, and no
 *     settings scope) still behave as before.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TraeUsageCard } from '../src/client/TraeUsageCard.tsx'
import { TRAE_USAGE_PATH, withTraeRegion } from '../src/status-paths.ts'
import type { TraeSettingsKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t = ((key: TraeSettingsKey, params?: Record<string, unknown>) =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`) as never

/**
 * A stand-in `settingsScope` over a mutable section document.
 * The clone is deliberately NOT `structuredClone`: a live reference
 * (`{get(): T}`) carries a function, which `structuredClone` refuses to copy.
 */
function makeScope(initial: Record<string, unknown>, writable = true) {
  let value: Record<string, unknown> = clonePreservingFunctions(initial)
  const listeners = new Set<() => void>()
  const writes: { field: string; value: unknown }[] = []
  return {
    writes,
    current: () => value,
    scope: {
      getSnapshot: () => ({ status: 'ready', value, writable }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      set: async (field: string, next: unknown) => {
        writes.push({ field, value: clonePreservingFunctions(next) })
        value = { ...value, [field]: clonePreservingFunctions(next) }
        for (const listener of listeners) listener()
      },
    },
  }
}

function clonePreservingFunctions<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(entry => clonePreservingFunctions(entry)) as T
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = clonePreservingFunctions(entry)
  }
  return out as T
}

function expand(): void {
  fireEvent.click(screen.getByRole('button', { name: /row\.title/ }))
}

function signedInUsage(models: { id: string, name: string }[] = []): Record<string, unknown> {
  return {
    status: 'signed-in',
    accountId: 'account-1',
    accountName: 'demo-user',
    tokenExpiresAtMs: Date.now() + 3_600_000,
    region: 'cn',
    enabled: true,
    accounts: [],
    models,
    enabledModelIds: models.map(m => m.id),
  }
}

function expectNoProviderSwitch(): void {
  expect(screen.queryByRole('checkbox', { name: /regionEnableLabel/ })).toBeNull()
  expect(document.querySelector('.dsm-trae-region-pref')).toBeNull()
  expect(document.querySelector('.dsm-trae-region-off-notice')).toBeNull()
  expect(screen.queryByText('row.regionOffNotice')).toBeNull()
}

describe('CN-only card has no provider on/off switch', () => {
  it('renders no enable checkbox in accounts or capabilities when signed in', async () => {
    const { scope } = makeScope({})
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith(TRAE_USAGE_PATH) || url.startsWith(withTraeRegion(TRAE_USAGE_PATH, 'cn'))) {
        return new Response(JSON.stringify(signedInUsage()), { status: 200 })
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 })
    })
    render(<TraeUsageCard t={t} settingsScope={scope as never} />)
    expand()
    await screen.findByRole('tab', { name: 'row.panelCapabilities' })
    expectNoProviderSwitch()

    fireEvent.click(screen.getByRole('tab', { name: 'row.panelCapabilities' }))
    await screen.findByRole('checkbox', { name: /row\.showPointsInMainUi\b/ })
    expectNoProviderSwitch()
  })

  it('renders no enable checkbox on the signed-out screen', () => {
    const { scope } = makeScope({})
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ status: 'signed-out', region: 'cn' }), { status: 200 }))
    render(<TraeUsageCard t={t} settingsScope={scope as never} />)
    expand()
    expectNoProviderSwitch()
  })

  it('ignores a stored enabled:false flag and never writes enabled:false back', async () => {
    const models = [{ id: 'glm-5.2', name: 'glm-5.2', contextWindow: 128_000, maxContextWindow: 200_000 }]
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith(withTraeRegion(TRAE_USAGE_PATH, 'cn')) || url.startsWith(TRAE_USAGE_PATH)) {
        return new Response(JSON.stringify(signedInUsage(models)), { status: 200 })
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 })
    })
    const state = makeScope({ regions: { cn: { enabled: false, enabledModelIds: ['glm-5.2'] } } })
    render(<TraeUsageCard t={t} settingsScope={state.scope as never} />)
    expand()
    fireEvent.click(await screen.findByRole('tab', { name: 'row.panelModels' }))
    await screen.findByRole('button', { name: 'row.contextAllMax' })
    expectNoProviderSwitch()

    fireEvent.click(screen.getByRole('button', { name: 'row.contextAllMax' }))
    const save = screen.getByRole('button', { name: 'row.save' }) as HTMLButtonElement
    fireEvent.click(save)

    await waitFor(() => {
      expect(state.writes.some(w => w.field === 'regions')).toBe(true)
    })
    const slot = state.current().regions as { cn?: { enabled?: unknown } }
    expect(slot.cn?.enabled).toBe(true)
  })

  it('ignores enabled:false inside 0.1.7 live references when rendering', async () => {
    const live = <T,>(value: T): { get: () => T } => ({ get: () => value })
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify(signedInUsage()), { status: 200 }))
    const { scope } = makeScope({ regions: live({ cn: live({ enabled: false }) }) })
    render(<TraeUsageCard t={t} settingsScope={scope as never} />)
    expand()
    await screen.findByRole('tab', { name: 'row.panelCapabilities' })
    fireEvent.click(screen.getByRole('tab', { name: 'row.panelCapabilities' }))
    const showPoints = await screen.findByRole('checkbox', { name: /row\.showPointsInMainUi\b/ }) as HTMLInputElement
    // Remaining switches still work; only the provider switch is gone.
    expect(showPoints.disabled).toBe(false)
    expectNoProviderSwitch()
  })
})

describe('TraeUsageCard container modes (unaffected by switch removal)', () => {
  it('renders expanded when the host opens it as a page', () => {
    const { scope } = makeScope({})
    render(<TraeUsageCard t={t} settingsScope={scope as never} view="page" />)
    expect(document.querySelector('.dsm-plugin-card-body')?.hasAttribute('hidden')).toBe(false)
    expect(screen.getByRole('checkbox', { name: /row\.showPointsInMainUi\b/ })).toBeTruthy()
  })

  it('starts collapsed when the host passes no view', () => {
    const { scope } = makeScope({})
    render(<TraeUsageCard t={t} settingsScope={scope as never} />)
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('renders read-only when no settings surface exists at all', () => {
    render(<TraeUsageCard t={t} />)
    expand()
    const showPoints = screen.getByRole('checkbox', { name: /row\.showPointsInMainUi\b/ }) as HTMLInputElement
    expect(showPoints.disabled).toBe(true)
    expectNoProviderSwitch()
  })
})
