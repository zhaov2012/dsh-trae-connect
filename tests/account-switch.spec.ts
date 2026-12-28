/**
 * The rules of a MANUAL account switch.
 *
 * WHY THIS FILE EXISTS — the pool and the binding are two different answers to
 * "who bills this request", and the Host OVERRULES the binding while the pool
 * picks by itself (`applyPoolSelection` → `store.setRotatedAccount`). A switch
 * that only wrote the binding therefore changed the settings file and nothing
 * else — the defect behind 「设置页面切换不了账号」.
 *
 * These tests pin the ORDER of the two writes (the pool's automatic picking
 * first, the binding second) and the rule that decides whether the first
 * write is needed at all: the pool overrules only when it is ENABLED **and**
 * picks by itself.
 */
import { describe, expect, it } from 'vitest'
import { applyAccountSwitch, planAccountSwitch, poolOverridesBinding, poolPickStateOf } from '../src/client/account-switch.ts'

/** A saved profile whose pool is on and picks by itself. */
const pooling = {
  accounts: { cn: 'old-account' },
  regions: {
    cn: {
      pool: {
        enabled: true,
        autoSelect: true,
        autoCheckin: true,
        memberAccountIds: ['a', 'b'],
        targetModelId: 'model-x',
      },
    },
  },
}

/** The pool slot of a planned 'regions' write. */
function poolSlot(regions: Record<string, unknown> | undefined): Record<string, unknown> {
  const cn = (regions?.['cn'] ?? {}) as { pool?: unknown }
  return (cn.pool ?? {}) as Record<string, unknown>
}

describe('the account switch plan', () => {
  it('1. no pool: the binding alone is the whole switch', () => {
    const plan = planAccountSwitch({ accounts: { cn: 'old-account' } }, 'cn', 'new-account')
    expect(plan.disabledAutoSelect).toBe(false)
    expect(plan.regions).toBeUndefined()
    expect(plan.accounts).toEqual({ cn: 'new-account' })
  })

  it('2. the pool is on and picks by itself: automatic picking is turned off first', () => {
    const plan = planAccountSwitch(pooling, 'cn', 'new-account')
    expect(plan.disabledAutoSelect).toBe(true)
    expect(plan.regions).toBeDefined()
    expect(poolSlot(plan.regions)['autoSelect']).toBe(false)
    // The pool STAYS on, and everything the user chose about it survives:
    // a switch changes who bills, not which accounts are pooled.
    expect(poolSlot(plan.regions)['enabled']).toBe(true)
    expect(poolSlot(plan.regions)['autoCheckin']).toBe(true)
    expect(poolSlot(plan.regions)['memberAccountIds']).toEqual(['a', 'b'])
    expect(poolSlot(plan.regions)['targetModelId']).toBe('model-x')
    expect(plan.accounts).toEqual({ cn: 'new-account' })
  })

  it('3. the pool is on but does not pick by itself: nothing to overrule', () => {
    const plan = planAccountSwitch({
      accounts: { cn: 'old-account' },
      regions: { cn: { pool: { enabled: true, autoSelect: false } } },
    }, 'cn', 'new-account')
    expect(plan.disabledAutoSelect).toBe(false)
    expect(plan.regions).toBeUndefined()
  })

  it('4. the pool is off but the saved preference says "pick automatically": still no overrule', () => {
    // The two switches are independent, and only the RUNNING combination
    // decides. Reading "autoSelect: true" as "the pool overrules" would switch
    // a pool that is not even on.
    const plan = planAccountSwitch({
      accounts: { cn: 'old-account' },
      regions: { cn: { pool: { enabled: false, autoSelect: true } } },
    }, 'cn', 'new-account')
    expect(plan.disabledAutoSelect).toBe(false)
    expect(plan.regions).toBeUndefined()
  })

  it('5. the other panels\' bindings are carried over', () => {
    const plan = planAccountSwitch({
      accounts: { cn: 'old-account', enterprise: 'other-account' },
    }, 'cn', 'new-account')
    expect(plan.accounts).toEqual({ cn: 'new-account', enterprise: 'other-account' })
  })

  it('6. an absent autoSelect means the pool picks by itself', () => {
    // The pool has always defaulted to picking by itself; reading the absent
    // field as OFF would silently change which account bills.
    expect(poolPickStateOf({ enabled: true })).toEqual({ enabled: true, autoSelect: true })
    expect(poolPickStateOf(undefined)).toEqual({ enabled: false, autoSelect: true })
    expect(poolOverridesBinding({ enabled: false, autoSelect: true })).toBe(false)
    expect(poolOverridesBinding({ enabled: true, autoSelect: false })).toBe(false)
    expect(poolOverridesBinding({ enabled: true, autoSelect: true })).toBe(true)
  })
})

describe('the account switch writes', () => {
  it('1. the pool\'s automatic picking is written off BEFORE the binding', async () => {
    const fields: string[] = []
    const plan = planAccountSwitch(pooling, 'cn', 'new-account')
    await applyAccountSwitch(async (field, value, landed) => {
      fields.push(field)
      // The read-back check sees the WHOLE settings section (that is what the
      // Host hands back), so the section is rebuilt around the written field.
      const readBack = field === 'accounts'
        ? { ...pooling, accounts: value }
        : { ...pooling, regions: value }
      // It must accept what was written and REJECT the state that was there
      // before — a check that accepts both proves nothing.
      expect(landed(readBack)).toBe(true)
      expect(landed(pooling)).toBe(false)
    }, plan)
    // The ORDER is the contract: a binding written first would be overruled
    // until the second write landed.
    expect(fields).toEqual(['regions', 'accounts'])
  })

  it('2. a refused first write stops the switch — no binding behind a broken pool', async () => {
    const fields: string[] = []
    const plan = planAccountSwitch(pooling, 'cn', 'new-account')
    await expect(applyAccountSwitch(async (field) => {
      fields.push(field)
      throw new Error('the Host refused the write')
    }, plan)).rejects.toThrow('the Host refused the write')
    expect(fields).toEqual(['regions'])
  })

  it('3. a plan that needs no pool write writes the binding only', async () => {
    const fields: string[] = []
    const plan = planAccountSwitch({ accounts: { cn: 'old-account' } }, 'cn', 'new-account')
    await applyAccountSwitch(async (field) => { fields.push(field) }, plan)
    expect(fields).toEqual(['accounts'])
  })
})
