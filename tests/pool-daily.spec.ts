import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TraePoolMember, TraePoolProbe } from '../src/account-pool.ts'
import {
  POOL_DAILY_TZ_OFFSET_MINUTES,
  poolDayKeyOf,
  pickDailyAccount,
  resolveDailyPick,
  type TraePoolDailyPick,
} from '../src/pool-daily.ts'
import {
  dropTraePoolProbe,
  readTraePoolDailyPick,
  readTraePoolProbes,
  writeTraePoolDailyPick,
  writeTraePoolProbes,
} from '../src/account-pool-store.ts'

// 2026-12-29 08:00:00 UTC == 2026-12-29 16:00:00 UTC+8.
const NOON_CN_MS = Date.UTC(2026, 11, 29, 8, 0, 0)
const A = 'a'.repeat(24)
const B = 'b'.repeat(24)
const C = 'c'.repeat(24)

function member(
  id: string,
  total: number | undefined,
  overrides: Partial<TraePoolMember> = {},
): TraePoolMember {
  return {
    account: { id, accountName: `demo-${id.slice(0, 4)}` },
    ...total === undefined ? {} : { credits: { total, expiringSoon: 0 } },
    ...overrides,
  }
}

function probe(overrides: Partial<TraePoolProbe> & Pick<TraePoolProbe, 'outcome'>): TraePoolProbe {
  return { atMs: NOON_CN_MS - 60_000, ...overrides }
}

function dailyPick(overrides: Partial<TraePoolDailyPick> = {}): TraePoolDailyPick {
  return { dayKey: poolDayKeyOf(NOON_CN_MS), accountId: A, pickedAtMs: NOON_CN_MS, ...overrides }
}

describe('poolDayKeyOf', () => {
  it('cuts the day at midnight UTC+8, not UTC midnight and not the machine timezone', () => {
    // 15:59:59.999 UTC is still 23:59:59 UTC+8 on the 29th.
    expect(poolDayKeyOf(Date.UTC(2026, 11, 29, 15, 59, 59, 999))).toBe('2026-12-29')
    // 16:00:00 UTC is 00:00:00 UTC+8 on the 30th.
    expect(poolDayKeyOf(Date.UTC(2026, 11, 29, 16, 0, 0, 0))).toBe('2026-12-30')
    expect(POOL_DAILY_TZ_OFFSET_MINUTES).toBe(480)
  })

  it('honours an explicit offset override', () => {
    expect(poolDayKeyOf(Date.UTC(2026, 11, 29, 16, 30, 0), 0)).toBe('2026-12-29')
  })
})

describe('pickDailyAccount', () => {
  it('picks the largest remaining General credit even when a poorer account has expiring credit', () => {
    const expiringPoor: TraePoolMember = {
      ...member(A, 100),
      credits: { total: 100, expiringSoon: 100, nearestExpiryMs: NOON_CN_MS + 3600_000 },
    }
    const rich = member(B, 500)
    expect(pickDailyAccount([expiringPoor, rich], NOON_CN_MS)?.id).toBe(B)
  })

  it('skips excluded accounts and prefers a cooled-down one that is due', () => {
    const limited = member(B, 900, { probe: probe({ outcome: 'rate-limited', retryAtMs: NOON_CN_MS + 10_000 }) })
    const rejected = member(C, 800, { probe: probe({ outcome: 'credential-rejected' }) })
    expect(pickDailyAccount([limited, rejected, member(A, 300)], NOON_CN_MS)?.id).toBe(A)

    const due = member(B, 900, { probe: probe({ outcome: 'rate-limited', retryAtMs: NOON_CN_MS - 1 }) })
    expect(pickDailyAccount([due, member(A, 300)], NOON_CN_MS)?.id).toBe(B)
  })

  it('treats unknown credits as zero so an unread balance never beats a known positive balance', () => {
    expect(pickDailyAccount([member(A, undefined), member(B, 1)], NOON_CN_MS)?.id).toBe(B)
  })

  it('breaks ties deterministically (token expiry, then account id)', () => {
    const older = member(B, 100, { tokenExpiresAtMs: NOON_CN_MS + 1000 })
    const fresher = member(C, 100, { tokenExpiresAtMs: NOON_CN_MS + 2000 })
    expect(pickDailyAccount([older, fresher], NOON_CN_MS)?.id).toBe(C)
    expect(pickDailyAccount([member(B, 100), member(A, 100)], NOON_CN_MS)?.id).toBe(A)
  })

  it('returns undefined when every member is excluded or the pool is empty', () => {
    const rejected = member(A, 900, { probe: probe({ outcome: 'credential-rejected' }) })
    expect(pickDailyAccount([rejected], NOON_CN_MS)).toBeUndefined()
    expect(pickDailyAccount([], NOON_CN_MS)).toBeUndefined()
  })
})

describe('resolveDailyPick', () => {
  it('keeps today\'s stored pick even when another member now has more credits (no intra-day bounce)', () => {
    const stored = dailyPick({ accountId: A })
    const result = resolveDailyPick(stored, [member(A, 100), member(B, 900)], NOON_CN_MS + 3600_000)
    expect(result.changed).toBe(false)
    expect(result.pick?.accountId).toBe(A)
  })

  it('re-picks on a new day', () => {
    const stored = dailyPick({ accountId: A, dayKey: '2026-12-28' })
    const result = resolveDailyPick(stored, [member(A, 100), member(B, 900)], NOON_CN_MS)
    expect(result.changed).toBe(true)
    expect(result.pick).toMatchObject({ accountId: B, dayKey: '2026-12-29' })
  })

  it('re-picks when today\'s account is no longer a member or is currently excluded', () => {
    const stored = dailyPick({ accountId: A })
    const notMember = resolveDailyPick(stored, [member(B, 500)], NOON_CN_MS + 1000)
    expect(notMember).toMatchObject({ changed: true })
    expect(notMember.pick?.accountId).toBe(B)

    const limited = member(A, 1000, { probe: probe({ outcome: 'rate-limited', retryAtMs: NOON_CN_MS + 600_000 }) })
    const excluded = resolveDailyPick(stored, [limited, member(B, 500)], NOON_CN_MS + 1000)
    expect(excluded).toMatchObject({ changed: true })
    expect(excluded.pick?.accountId).toBe(B)
  })

  it('returns no pick (and not changed when nothing was stored) when nobody can serve', () => {
    const rejected = member(A, 900, { probe: probe({ outcome: 'credential-rejected' }) })
    expect(resolveDailyPick(undefined, [rejected], NOON_CN_MS)).toEqual({ pick: undefined, changed: false })
    expect(resolveDailyPick(dailyPick(), [rejected], NOON_CN_MS).pick).toBeUndefined()
  })
})

describe('daily pick persistence in the pool store', () => {
  let home: string
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'trae-pool-daily-'))
    process.env['DSH_HOME'] = home
  })
  afterEach(async () => {
    delete process.env['DSH_HOME']
    await rm(home, { recursive: true, force: true })
  })

  it('round-trips the daily pick alongside probes and preserves it across probe writes', async () => {
    await writeTraePoolDailyPick('cn', dailyPick({ accountId: A, creditsTotal: 412 }))
    expect(await readTraePoolDailyPick('cn')).toEqual(dailyPick({ accountId: A, creditsTotal: 412 }))

    await writeTraePoolProbes('cn', { [B]: { outcome: 'ok', atMs: NOON_CN_MS } })
    expect(await readTraePoolDailyPick('cn')).toEqual(dailyPick({ accountId: A, creditsTotal: 412 }))
    expect(await readTraePoolProbes('cn')).toHaveProperty([B])
  })

  it('preserves the daily pick when another account\'s probe is dropped (and when a non-probe account is dropped)', async () => {
    await writeTraePoolProbes('cn', { [B]: { outcome: 'rate-limited', atMs: NOON_CN_MS } })
    await writeTraePoolDailyPick('cn', dailyPick({ accountId: A }))

    await dropTraePoolProbe('cn', B)
    expect(await readTraePoolProbes('cn')).toEqual({})
    expect(await readTraePoolDailyPick('cn')).toEqual(dailyPick({ accountId: A }))

    await dropTraePoolProbe('cn', C)
    expect(await readTraePoolDailyPick('cn')).toEqual(dailyPick({ accountId: A }))
  })

  it('ignores a malformed daily field without losing probes, and rejects an unknown store version', async () => {
    await writeTraePoolProbes('cn', { [A]: { outcome: 'ok', atMs: NOON_CN_MS } })
    const path = join(home, '.trae-pool.cn.json')
    const { readFile, writeFile } = await import('node:fs/promises')
    const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    await writeFile(path, JSON.stringify({ ...raw, daily: { dayKey: 'not-a-day', accountId: A, pickedAtMs: 'soon' } }), 'utf8')

    expect(await readTraePoolDailyPick('cn')).toBeUndefined()
    expect(await readTraePoolProbes('cn')).toHaveProperty([A])
  })
})
