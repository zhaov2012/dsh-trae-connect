import { describe, expect, it } from 'vitest'
import {
  MODEL_BUSY_COOLDOWN_MS,
  POOL_UNKNOWN_COOLDOWN_MS,
  exclusionOf,
  healPoolProbe,
  poolOutcomeForFailure,
  type TraePoolProbe,
} from '../src/account-pool.ts'
import { traeWebPool, type TraePoolDeps, type TraeUsageRouteOptions } from '../src/web-status.ts'
import type { TraePanel } from '../src/region.ts'

const INCOMPLETE_MSG = 'server: Trae returned an incomplete response · upstream: agent-v3 ended with task_completion=false; finish_reason=unknown'

describe('empty / incomplete turn is not "account unavailable"', () => {
  it('records a live agent-v3 incomplete turn as failed, never unavailable', () => {
    expect(poolOutcomeForFailure('server', 'Trae returned an incomplete response · upstream: agent-v3 ended with task_completion=false; finish_reason=unknown')).toBe('failed')
    expect(poolOutcomeForFailure('server', 'agent-v3 returned no content; finish_reason=unknown')).toBe('failed')
    expect(poolOutcomeForFailure('server', 'agent-v3 stream error: socket hang up')).toBe('unavailable')
  })

  it('heals a stored unavailable probe whose message is an empty turn and drops it after a short cooldown', () => {
    const now = Date.now()
    const old: TraePoolProbe = {
      outcome: 'unavailable',
      atMs: now - 5 * 60_000,
      source: 'live-request',
      message: INCOMPLETE_MSG,
    }
    const healed = healPoolProbe(old, now)
    expect(healed.outcome).toBe('failed')
    expect(healed.retryAtMs).toBeUndefined()
    expect(exclusionOf(healed, now)).toBeUndefined()

    // A FRESH empty turn only benches the account on the short model-busy clock,
    // never the generic 30-minute unavailable fallback.
    const fresh = { ...healed, atMs: now }
    expect(exclusionOf(fresh, now + 1_000)).toBe('failed')
    expect(exclusionOf(fresh, now + MODEL_BUSY_COOLDOWN_MS)).toBeUndefined()
    expect(MODEL_BUSY_COOLDOWN_MS).toBeLessThan(POOL_UNKNOWN_COOLDOWN_MS)
  })

  it('projects a healed, already-expired empty-turn probe as neither excluded nor measured', async () => {
    const now = Date.now()
    const A = 'a'.repeat(24)
    const bag = {
      preferences: () => ({ enabled: true, memberAccountIds: [A] }),
      members: async () => [{
        account: { id: A, accountName: 'demo-a' },
        credits: { total: 10, expiringSoon: 0 },
        probe: { outcome: 'unavailable' as const, atMs: now - 5 * 60_000, source: 'live-request' as const, message: INCOMPLETE_MSG },
      }],
      catalog: () => [],
      currentAccountId: async () => A,
      checkinSupported: () => true,
      otherAccounts: async () => [{ id: A, accountName: 'demo-a' }],
    } as unknown as TraePoolDeps
    const doc = await traeWebPool({ pool: bag } as unknown as TraeUsageRouteOptions, 'cn' as TraePanel)
    const row = doc?.accounts.find(a => a.accountId === A)
    expect(row?.probe).toBeUndefined()
    expect(row?.excludedBy).toBeUndefined()
  })
})
