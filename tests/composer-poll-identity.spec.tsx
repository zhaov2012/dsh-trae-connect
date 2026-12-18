// @vitest-environment jsdom
/**
 * A poll refreshes the USAGE document, and nothing else.
 *
 * The per-account table is a separate read (`TRAE_ACCOUNT_CREDITS_PATH`) paid
 * only while the panel is open. It used to be re-read on every five-minute
 * cycle as a side effect: the effect that fetched it was keyed on a callback
 * whose identity changed on every poll, because the callback closed over the
 * usage document and every poll stores a fresh object. Nothing failed — the
 * extra reads hit the same URL and the same fixture answered — so the only
 * observable difference is the COUNT across a poll, which is what this file
 * measures (m02675 found it by mutation, not by a red test).
 *
 * CN-ONLY: this used to render `trae-global`, which no longer exists. The
 * count it measures is unchanged, because the table's own route is per region
 * and `trae` is the only region left.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { COMPOSER_POINTS_REFRESH_INTERVAL_MS, ComposerPoints } from '../src/client/ComposerPoints.tsx'
import { TRAE_ACCOUNT_CREDITS_PATH, TRAE_USAGE_PATH } from '../src/status-paths.ts'
import type { TraeSettingsKey } from '../src/client/locales.ts'

const t = ((key: TraeSettingsKey) => key) as (key: TraeSettingsKey, params?: Record<string, unknown>) => string

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

/** Counts the reads of each route, so "which document was re-read" is observable. */
function stubHost(): { usageReads: () => number; creditsReads: () => number } {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = String(input)
    calls.push(url)
    if (url.startsWith(TRAE_ACCOUNT_CREDITS_PATH)) {
      return new Response(JSON.stringify({ accounts: [] }), { status: 200 })
    }
    return new Response(JSON.stringify({
      status: 'signed-in',
      accountId: 'account-1',
      accountName: 'Account 1',
      tokenExpiresAtMs: Date.now() + 3_600_000,
      region: 'cn',
      accounts: [
        { id: 'account-1', accountName: 'Account 1', region: 'cn', selected: true },
      ],
      models: [],
      enabledModelIds: [],
    }), { status: 200 })
  })
  const countOf = (path: string): number => calls.filter(url => url.startsWith(path)).length
  return {
    usageReads: () => countOf(TRAE_USAGE_PATH),
    creditsReads: () => countOf(TRAE_ACCOUNT_CREDITS_PATH),
  }
}

describe('a poll re-reads the usage document and leaves the table alone', () => {
  it('reads the table on open, and adds no table reads when the poll fires', async () => {
    // Fake timers BEFORE render: the poll's `setInterval` is created inside the
    // component's first effect, and switching to fake timers afterwards leaves
    // that real interval running — the test would then "pass" by never firing
    // the poll at all, which is exactly the hole the mutation check exposed.
    vi.useFakeTimers()
    const host = stubHost()
    const { container } = render(
      <ComposerPoints t={t} provider="trae" region="cn" />,
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText(/composer\.points/)).toBeTruthy()
    // The trigger's own read happens on mount; the table waits for the open.
    expect(host.creditsReads()).toBe(0)
    const usageAfterMount = host.usageReads()
    expect(usageAfterMount).toBe(1)

    // Open the panel: this is the read the design wants, one table read and one
    // fresh usage read so both numbers describe the same moment.
    const trigger = container.querySelector('.dsm-trae-composer-points-trigger') as HTMLButtonElement
    fireEvent.click(trigger)
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText(/composer\.panelTitle/)).toBeTruthy()
    await vi.advanceTimersByTimeAsync(0)
    const creditsAfterOpen = host.creditsReads()
    expect(creditsAfterOpen).toBe(1)

    // Now let the poll fire. The usage document is re-read; the table is NOT,
    // because its read belongs to the panel being opened.
    await vi.advanceTimersByTimeAsync(COMPOSER_POINTS_REFRESH_INTERVAL_MS + 100)

    expect(host.usageReads()).toBeGreaterThan(usageAfterMount)
    expect(host.creditsReads()).toBe(creditsAfterOpen)
  })
})
