// @vitest-environment jsdom
/**
 * The card's 设置 block — the composer-credit readout switch, and the
 * follow-the-app switch beside it.
 *
 * WHY THIS FILE EXISTS: `showPointsInMainUi` is the ONLY switch for a readout
 * that lives in the shared composer toolbar, and the card is its ONLY writer. A
 * switch that renders but commits nothing — or commits a value the readout does
 * not read — leaves the feature unreachable with no way for the user to tell,
 * which is exactly the failure mode this plugin already shipped once (the 2.9.x
 * switch that painted but never persisted). So this spec renders the SHIPPED
 * card, clicks the real input, and asserts on the settings WRITE rather than on
 * internals.
 *
 * CN-ONLY: this fork serves the domestic service and publishes one panel, so the
 * switch and the seat picker appear on that one panel only. The 国际版 specs that
 * used to live here (the box on both tabs, the same write from either, the
 * `row.showPointsInMainUiHintAi` wording) are gone with the panel they described
 * — keeping them would assert about a tab that cannot be rendered. What survives
 * from them is the part that was never about the second region: the box writes
 * exactly one field, and the hint names the figure the reader will actually see.
 *
 * The block commits on the click that flips a switch — there is no 保存 button —
 * so the write assertions follow the tick.
 *
 * The control is selected by its LABEL, never by position: the card also
 * carries other preference rows, and a positional pick would silently start
 * asserting about the wrong control.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TraeUsageCard } from '../src/client/TraeUsageCard.tsx'
import { composerPointsEnabledOf } from '../src/client/ComposerPointsGate.tsx'
import type { TraeSettingsKey } from '../src/client/locales.ts'

afterEach(cleanup)

const t = ((key: TraeSettingsKey, params?: Record<string, unknown>) =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`) as never

/** A settings scope over a mutable section document, recording every write. */
function makeScope(initial: Record<string, unknown>, writable = true) {
  let value: Record<string, unknown> = { ...initial }
  const listeners = new Set<() => void>()
  const writes: { field: string; value: unknown }[] = []
  return {
    writes,
    snapshot: () => value,
    scope: {
      getSnapshot: () => ({ status: 'ready', value, writable }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      set: async (field: string, next: unknown) => {
        writes.push({ field, value: next })
        value = { ...value, [field]: next }
        for (const listener of listeners) listener()
      },
    },
  }
}

/** The card body only exists once the card is expanded. */
function renderOpen(scope: unknown): void {
  render(<TraeUsageCard t={t} settingsScope={scope as never} />)
  fireEvent.click(screen.getByRole('button', { name: /row\.title/ }))
}

/** The composer-credits checkbox, by its own label. */
function creditsSwitch(): HTMLInputElement {
  // The label WRAPS the hint, so the accessible name is the label plus the hint
  // text — anchoring on the start keeps this independent of how the hint reads.
  const [box] = screen.getAllByRole('checkbox', { name: /^row\.showPointsInMainUi\b/ }) as HTMLInputElement[]
  if (box === undefined) throw new Error('the composer-credits checkbox is missing from the card')
  return box
}

/**
 * Wait for one preference write to reach the recorded document.
 *
 * There is no 保存 button: the 设置 block's switches commit on the click that
 * flips them, matching the sibling dsh-connect-workbuddy card. So the assertion
 * is simply that the write follows the tick.
 */
async function waitForWrite(writes: { field: string; value: unknown }[]): Promise<void> {
  await vi.waitFor(() => { expect(writes.length).toBeGreaterThan(0) })
}

describe('the composer-credits switch in the card', () => {
  it('exists and is UNCHECKED when nothing is stored (the host default is off)', () => {
    renderOpen(makeScope({}).scope)
    expect(creditsSwitch().checked).toBe(false)
  })

  it('is checked when the stored value is true, so an existing opt-in survives', () => {
    // The field is reused from the retired sidebar switch on purpose: a user who
    // had it on must keep the readout after upgrading, not find it silently off.
    renderOpen(makeScope({ showPointsInMainUi: true }).scope)
    expect(creditsSwitch().checked).toBe(true)
  })

  it('writes on the click that flips it — there is no 保存 to press', async () => {
    const holder = makeScope({})
    renderOpen(holder.scope)
    expect(creditsSwitch().checked).toBe(false)
    fireEvent.click(creditsSwitch())
    // The whole point of dropping the draft: one click, one write. A leftover
    // 保存/放弃 pair would leave this tick uncommitted and the readout off.
    await waitForWrite(holder.writes)
    expect(holder.writes).toEqual([{ field: 'showPointsInMainUi', value: true }])
    expect(composerPointsEnabledOf(holder.scope as never)).toBe(true)
  })

  it('writes false when unticked again, leaving the readout with nothing to render', async () => {
    const holder = makeScope({ showPointsInMainUi: true })
    renderOpen(holder.scope)
    const box = creditsSwitch()
    expect(box.checked).toBe(true)
    fireEvent.click(box)
    await waitForWrite(holder.writes)
    expect(holder.writes).toEqual([{ field: 'showPointsInMainUi', value: false }])
    expect(composerPointsEnabledOf(holder.scope as never)).toBe(false)
  })

  it('writes ONLY the switch that was clicked, never anything else', async () => {
    // An immediate write must name exactly one field: sending more would let
    // this click clobber a change made elsewhere with the value this card
    // happened to read.
    const holder = makeScope({})
    renderOpen(holder.scope)
    fireEvent.click(creditsSwitch())
    await waitForWrite(holder.writes)
    expect(holder.writes).toEqual([{ field: 'showPointsInMainUi', value: true }])
  })

  it('gives the flipped box the value the write landed, with no dirty badge to show', async () => {
    const holder = makeScope({})
    renderOpen(holder.scope)
    fireEvent.click(creditsSwitch())
    // The optimistic overlay is dropped once the write settles, so the box then
    // reads the committed document. Nothing may be left saying "unsaved".
    await waitForWrite(holder.writes)
    expect(creditsSwitch().checked).toBe(true)
    expect(screen.queryByText('row.settingsDirty')).toBeNull()
  })

  it('names the readout this panel actually gets in the hint', () => {
    // The hint must describe the figure the reader is about to turn on. With one
    // panel there is one figure — a CN balance — so the CN wording is the only
    // one that can be true. The retired international wording
    // (`row.showPointsInMainUiHintAi`, "the global plan") described a readout
    // this fork no longer has; asserting its ABSENCE pins that it cannot come
    // back by a stray locale merge.
    renderOpen(makeScope({}).scope)
    expect(screen.getByText('row.showPointsInMainUiHint')).toBeTruthy()
    expect(screen.queryByText('row.showPointsInMainUiHintAi')).toBeNull()
  })

  it('refuses to write on a read-only scope, and stays unchecked', () => {
    const holder = makeScope({}, false)
    renderOpen(holder.scope)
    const box = creditsSwitch()
    expect(box.disabled).toBe(true)
    fireEvent.click(box)
    expect(holder.writes).toHaveLength(0)
  })
})

describe('the credit-position picker in the card (learned from workbuddy #62)', () => {
  /**
   * The picker, by its OWN label rather than by position or by tag.
   *
   * The label is `row.creditPositionLabel` and its own CSS class, deliberately
   * not the plain preference label the two checkboxes use — a positional or
   * role-only pick would start asserting about a checkbox the moment the block
   * is reordered, which is exactly how a guard stops guarding.
   */
  function positionPicker(): HTMLSelectElement {
    const [box] = screen.getAllByRole('combobox', { name: /row\.creditPositionAria/ }) as HTMLSelectElement[]
    if (box === undefined) throw new Error('the credit-position picker is missing from the card')
    return box
  }

  it('defaults to the composer toolbar when nothing is stored', () => {
    // The default is what keeps an upgrade from moving anyone's readout: before
    // this setting existed the composer row was the only seat.
    renderOpen(makeScope({ showPointsInMainUi: true }).scope)
    expect(positionPicker().value).toBe('composer')
  })

  it('shows the stored seat for the cn panel', () => {
    // One panel, one seat. A document written by 4.19.x may also carry
    // `regions.ai.creditPosition`; that slot is not drawn anywhere any more, so
    // the picker must read the CN slot and nothing else.
    renderOpen(makeScope({
      showPointsInMainUi: true,
      regions: { cn: { creditPosition: 'stats' }, ai: { creditPosition: 'composer' } },
    }).scope)
    expect(positionPicker().value).toBe('stats')
  })

  it('writes the picked seat into the cn slot alone, carrying the rest through', async () => {
    // The write must be a whole-slot merge, so moving the readout cannot drop
    // that region's model picks — and a legacy `ai` slot in an upgraded document
    // must ride along untouched rather than be deleted by a key it does not know.
    const holder = makeScope({
      showPointsInMainUi: true,
      regions: {
        cn: { enabledModelIds: ['m1'], creditPosition: 'composer' },
        ai: { creditPosition: 'stats' },
      },
    })
    renderOpen(holder.scope)
    fireEvent.change(positionPicker(), { target: { value: 'stats' } })
    await waitForWrite(holder.writes)

    expect(holder.writes).toHaveLength(1)
    expect(holder.writes[0]?.field).toBe('regions')
    const regions = holder.writes[0]?.value as Record<string, Record<string, unknown>>
    expect(regions['cn']?.['creditPosition']).toBe('stats')
    expect(regions['cn']?.['enabledModelIds']).toEqual(['m1'])
    expect(regions['ai']?.['creditPosition']).toBe('stats')
  })

  it('disables the picker for a panel that is switched off, rather than hiding it', () => {
    // A panel that is off has no readout to place, so the control must not
    // write. It is DISABLED rather than removed: a control that vanished would
    // read as the feature having gone away.
    const holder = makeScope({ showPointsInMainUi: true, regions: { cn: { enabled: false } } })
    renderOpen(holder.scope)
    expect(positionPicker().disabled).toBe(true)
  })

  it('is independent of the show/hide box: a hidden readout keeps its seat', async () => {
    // The two answer different questions. With the readout hidden the seat is
    // still stored, so turning it back on returns it to where the user put it
    // instead of resetting to the default.
    const holder = makeScope({ showPointsInMainUi: false, regions: { cn: { creditPosition: 'stats' } } })
    renderOpen(holder.scope)
    expect(creditsSwitch().checked).toBe(false)
    expect(positionPicker().value).toBe('stats')
    fireEvent.change(positionPicker(), { target: { value: 'composer' } })
    await waitForWrite(holder.writes)
    expect(holder.writes[0]?.value).toMatchObject({ cn: { creditPosition: 'composer' } })
  })

  it('refuses to write on a read-only scope', () => {
    const holder = makeScope({ showPointsInMainUi: true }, false)
    renderOpen(holder.scope)
    const picker = positionPicker()
    expect(picker.disabled).toBe(true)
    fireEvent.change(picker, { target: { value: 'stats' } })
    expect(holder.writes).toHaveLength(0)
  })
})
