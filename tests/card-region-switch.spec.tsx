// @vitest-environment jsdom
/**
 * The card's provider on/off checkbox, driven through a REAL click (issue #11).
 *
 * WHY THIS FILE EXISTS — read before deleting or weakening it:
 * the first shipped version of this switch was broken: the card passed the WHOLE
 * settings section to a helper that expected the `regions` sub-object, so the
 * lookup read `section['cn']`, found nothing, and answered `true` forever. The
 * checkbox stayed pinned checked and clicking it appeared to do nothing — while
 * the write had actually succeeded. Host-side tests all passed, because they
 * called the helper directly with the CORRECT argument; nothing exercised the
 * card's own call site. Repo wisdom at the time was a hand-copied "mirror" spec
 * (see `client-fallback.spec.ts`'s DRIFT WARNING), which cannot catch this.
 *
 * So: this spec renders the SHIPPED `TraeUsageCard` and clicks the real input.
 * Assert on the settings WRITE (`scope.set`) and on the rendered state, never on
 * internals.
 *
 * CN-ONLY: this fork publishes exactly one panel (`TRAE_PANELS === ['cn']`), so
 * the switch is a single box. The enterprise and international cases that used
 * to live here were removed with the pools they switched — `tests/cn-only.spec.ts`
 * is the guard that keeps them from coming back.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TraeUsageCard } from '../src/client/TraeUsageCard.tsx'
import type { TraeSettingsKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t = ((key: TraeSettingsKey, params?: Record<string, unknown>) =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`) as never

/**
 * A stand-in `settingsScope` over a mutable section document. Mirrors the real
 * contract the card depends on: `getSnapshot()` returns the WHOLE settings
 * section (that shape is the whole point of this spec), and `set(field, value)`
 * commits one top-level field and notifies subscribers.
 *
 * The clone is deliberately NOT `structuredClone`: a live reference
 * (`{get(): T}`) carries a function, which `structuredClone` refuses to copy —
 * and those references are exactly what the 0.1.7 cases below must exercise.
 */
function makeScope(initial: Record<string, unknown>, writable = true) {
  let value: Record<string, unknown> = clonePreservingFunctions(initial)
  const listeners = new Set<() => void>()
  const writes: { field: string; value: unknown }[] = []
  return {
    writes,
    snapshot: () => value,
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

/** Structural copy that keeps functions (a live reference is not cloneable). */
function clonePreservingFunctions<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(entry => clonePreservingFunctions(entry)) as T
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = clonePreservingFunctions(entry)
  }
  return out as T
}

/** The card body (and therefore the switches) only exists once expanded. */
function expand(): void {
  fireEvent.click(screen.getByRole('button', { name: /row\.title/ }))
}

/**
 * The provider switch.
 *
 * Selected by its ACCESSIBLE NAME, not by position: the capabilities section
 * carries several switches, and a positional pick would silently start
 * asserting about the wrong control the next time a checkbox is added above
 * it.
 *
 * CN-ONLY: the box no longer sits beside a region tab (that row is gone); it
 * is the first line of the capabilities section, and its label IS its
 * <label>, so the accessible name carries the text and needs no ARIA.
 */
function panelSwitch(): HTMLInputElement {
  return screen.getByRole('checkbox', { name: /row\.regionEnableLabel/ }) as HTMLInputElement
}

/** Render the card already expanded — the state most assertions need. */
function renderOpen(scope: unknown): void {
  render(<TraeUsageCard t={t} settingsScope={scope as never} />)
  expand()
}

/**
 * A signed-in usage document.
 *
 * The section strip is drawn only while signed in (a signed-out card is one
 * screen of instructions), so a test that wants to assert about the SECTIONS
 * needs a signed-in card — the region row used to provide a tablist even when
 * signed out, and CN-ONLY removed it, so that shortcut is gone.
 */
function signedInUsage(): Record<string, unknown> {
  return {
    status: 'signed-in',
    accountId: 'account-1',
    accountName: 'demo-user',
    tokenExpiresAtMs: Date.now() + 3_600_000,
    region: 'cn',
    enabled: true,
    accounts: [],
    models: [],
    enabledModelIds: [],
  }
}

/** The single committed write, asserted so strict indexing stays happy. */
function onlyWrite(writes: { field: string; value: unknown }[]): { field: string; value: unknown } {
  const [first] = writes
  if (first === undefined || writes.length !== 1) {
    throw new Error(`expected exactly one write, saw ${writes.length}`)
  }
  return first
}

describe('TraeUsageCard provider on/off switch', () => {
  it('renders the tab checked when nothing is stored', () => {
    const { scope } = makeScope({})
    renderOpen(scope)
    expect(panelSwitch().checked).toBe(true)
  })

  it('shows an unchecked box for a region stored as enabled:false', () => {
    // THE REGRESSION: with the whole section passed to the helper, this box
    // rendered checked. It must reflect the stored `false`.
    const { scope } = makeScope({ regions: { cn: { enabled: false } } })
    renderOpen(scope)
    expect(panelSwitch().checked).toBe(false)
  })

  it('writes enabled:false for the clicked region and flips the box', async () => {
    const state = makeScope({})
    renderOpen(state.scope)
    const box = panelSwitch()
    expect(box.checked).toBe(true)

    fireEvent.click(box)

    // The write must go to the `regions` field and carry only the flag — and it
    // must NOT be nested under another `regions` key.
    await vi.waitFor(() => { expect(state.writes.length).toBe(1) })
    const write = onlyWrite(state.writes)
    expect(write.field).toBe('regions')
    expect(write.value).toEqual({ cn: { enabled: false } })

    // …and the box the user clicked now reads as unchecked.
    await vi.waitFor(() => { expect(panelSwitch().checked).toBe(false) })
  })

  it('re-enables a disabled region and preserves its stored model state', async () => {
    const state = makeScope({
      regions: { cn: { enabled: false, enabledModelIds: ['glm-5.2'], contextBudgets: { 'glm-5.2': 200_000 } } },
    })
    renderOpen(state.scope)
    expect(panelSwitch().checked).toBe(false)

    fireEvent.click(panelSwitch())

    await vi.waitFor(() => { expect(state.writes.length).toBe(1) })
    // Toggling must never discard the user's picks.
    expect(onlyWrite(state.writes).value).toEqual({
      cn: { enabled: true, enabledModelIds: ['glm-5.2'], contextBudgets: { 'glm-5.2': 200_000 } },
    })
  })

  it('does not switch sections when the box is clicked', async () => {
    // The switch is a SWITCH, not a tab: clicking it must leave the section
    // strip alone. (It used to sit BESIDE a region tab button, where nesting
    // it inside the button would have let the tab handler steal the click.)
    const state = makeScope({})
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(signedInUsage()), { status: 200 }))
    renderOpen(state.scope)
    // The switch lives in the capabilities section, so open it first.
    fireEvent.click(await screen.findByRole('tab', { name: 'row.panelCapabilities' }))
    expect(screen.getByRole('tab', { selected: true }).textContent).toContain('row.panelCapabilities')

    fireEvent.click(panelSwitch())

    await vi.waitFor(() => { expect(state.writes.length).toBe(1) })
    // Still the capabilities section — the click did not travel to a tab.
    expect(screen.getByRole('tab', { selected: true }).textContent).toContain('row.panelCapabilities')
  })

  it('explains itself in the panel of a switched-off region', () => {
    const { scope } = makeScope({ regions: { cn: { enabled: false } } })
    renderOpen(scope)
    // The user must be told the models are gone but the settings survived —
    // silence here is what made the original bug so confusing.
    expect(screen.getByText('row.regionOffNotice')).toBeTruthy()
  })

  it('disables the boxes when settings are not writable', () => {
    const { scope } = makeScope({}, false)
    renderOpen(scope)
    expect(panelSwitch().disabled).toBe(true)
  })
})

/**
 * DSH 0.1.7 hands a volatile-marked field over as a `{get(): T}` LIVE
 * REFERENCE. A reference is still `typeof === 'object'`, so it passes a naive
 * object check and every lookup on it answers `undefined` — and spreading one
 * yields `{get: <function>}` rather than the value, silently DROPPING every
 * sibling it was meant to preserve.
 */
describe('TraeUsageCard over 0.1.7 live references', () => {
  const live = <T,>(value: T): { get: () => T } => ({ get: () => value })

  it('reads the stored flag through a live reference', () => {
    // `regions` (and the slot inside it) both arrive as references on 0.1.7.
    const { scope } = makeScope({ regions: live({ cn: live({ enabled: false }) }) })
    renderOpen(scope)
    // Without unwrapping, the flag would read as enabled — the box would be
    // pinned checked no matter what the document says.
    expect(panelSwitch().checked).toBe(false)
  })

  it('carries the stored model picks through the merge instead of dropping them', async () => {
    const state = makeScope({
      regions: live({ cn: live({ enabled: true, enabledModelIds: ['keep-me'] }) }),
    })
    renderOpen(state.scope)

    fireEvent.click(panelSwitch())

    await vi.waitFor(() => { expect(state.writes.length).toBe(1) })
    const written = onlyWrite(state.writes).value as Record<string, unknown>
    expect(Object.keys(written)).toEqual(['cn'])
    expect((written.cn as { enabledModelIds?: unknown }).enabledModelIds).toEqual(['keep-me'])
    expect((written.cn as { enabled?: unknown }).enabled).toBe(false)
    // And no live reference leaked into the document.
    for (const slot of Object.values(written)) {
      expect(typeof (slot as { get?: unknown }).get).toBe('undefined')
    }
  })

  it('surfaces a write the Host refused instead of silently reverting', async () => {
    // 0.1.7 can accept the call and still not materialize the value: the write
    // resolves while the document is unchanged. The card must SAY so — silence
    // is what makes "the box flips back by itself" so confusing.
    const state = makeScope({ regions: { cn: { enabled: true } } })
    // A scope that resolves normally but never commits.
    const locked = {
      getSnapshot: state.scope.getSnapshot,
      subscribe: state.scope.subscribe,
      set: async () => false,
    }
    render(<TraeUsageCard t={t} settingsScope={locked as never} />)
    expand()

    fireEvent.click(panelSwitch())

    await vi.waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('row.settingsWriteFailed')
    })
  })

  it('surfaces a write the Host accepted but never persisted', async () => {
    // The subtler 0.1.7 failure: `set()` resolves TRUE (the transport accepted
    // it) while the document is unchanged — a rejected write reloads Host state
    // and merely returns. Reporting success here is what makes the control flip
    // and then quietly snap back, so the read-back is the guard that catches it.
    const state = makeScope({ regions: { cn: { enabled: true } } })
    const acceptedButDropped = {
      getSnapshot: state.scope.getSnapshot,
      subscribe: state.scope.subscribe,
      set: async () => true,
    }
    render(<TraeUsageCard t={t} settingsScope={acceptedButDropped as never} />)
    expand()

    fireEvent.click(panelSwitch())

    await vi.waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('row.settingsWriteFailed')
    })
  })

  it('renders expanded when the host opens it as a page', () => {
    // The plugin manager passes `view: 'page'` for the full form; starting
    // collapsed there would show the user a one-line row instead of the form.
    const { scope } = makeScope({})
    render(<TraeUsageCard t={t} settingsScope={scope as never} view="page" />)
    // The body is the card's own, drawn without a click. (The section strip
    // is NOT the marker here: it appears only while signed in, and CN-ONLY
    // took away the region row that used to be a tablist in every state.)
    expect(document.querySelector('.dsm-plugin-card-body')?.hasAttribute('hidden')).toBe(false)
    expect(screen.getByRole('checkbox', { name: /row\.regionEnableLabel/ })).toBeTruthy()
  })

  it('starts collapsed when the host passes no view', () => {
    const { scope } = makeScope({})
    render(<TraeUsageCard t={t} settingsScope={scope as never} />)
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('renders read-only when no settings surface exists at all', () => {
    // A line with neither settings service still gets the card; only saving
    // needs the scope, so every write control must be inert rather than absent.
    render(<TraeUsageCard t={t} />)
    expand()
    expect(panelSwitch().disabled).toBe(true)
  })
})
