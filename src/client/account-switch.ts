/**
 * The rules of a MANUAL account switch.
 *
 * WHY THIS FILE EXISTS — "which account bills this request" has TWO answers in
 * this plugin: the saved BINDING (`accounts.<panel>`) and the POOL's rotation
 * (`store.setRotatedAccount`). While the pool picks by itself the Host
 * OVERRULES the binding on every request (`applyPoolSelection` in
 * `src/index.ts`), so a switch that only writes the binding changes nothing on
 * screen — the defect behind 「设置页面切换不了账号」: the control accepted the
 * click, the settings file changed, and the next request went to a different
 * account anyway.
 *
 * A manual switch therefore needs TWO writes, in this order:
 *
 *   1. `'regions'` — turn the pool's automatic picking OFF for that panel
 *      (`pool.autoSelect = false`), so the Host stops overruling;
 *   2. `'accounts'` — bind the account the user picked.
 *
 * The order IS the contract: a binding written first would be overruled until
 * the second write landed, so a user who watches the account change and then
 * watch it change back has been shown a lie.
 *
 * The pool STAYS enabled. Membership, the automatic check-in, the member table
 * and the failover rules are untouched; only "who bills this request" changes.
 *
 * Pure on purpose: the same rules decide what the card writes and what the
 * card tells the user it did, and a rule that can only be checked by clicking
 * the Host is a rule nobody can review.
 *
 * @module dsh-trae-connect/client/account-switch
 */

import { configuredAccountsOf, nextRegionPool, regionPoolOf } from '../status-paths.ts'
import type { TraePoolPreferences } from '../status-paths.ts'
import type { TraePanel } from '../region.ts'

/**
 * What the pool is doing, as the SAVED preferences say.
 *
 * Read from the settings document, never from the usage answer: the two can
 * disagree for a moment (a save that has not been re-read yet), and the
 * question here is "what would the Host do with the binding I am about to
 * write" — a question about the SAVED state.
 */
export interface PoolPickState {
  /** The pool is what bills this panel at all. */
  enabled: boolean
  /** The pool picks the account by itself. */
  autoSelect: boolean
}

/**
 * Whether the pool would overrule a manual binding.
 *
 * The Host's own rule (`applyPoolSelection`): the pool overrules the binding
 * only when it is ENABLED **and** it picks by itself. Either switch alone
 * hands the decision back to the user, so the answer is the conjunction and
 * not "the pool is on".
 */
export function poolOverridesBinding(state: PoolPickState): boolean {
  return state.enabled && state.autoSelect
}

/**
 * Read the pick state out of saved pool preferences.
 *
 * An absent `autoSelect` means ON: the pool has always defaulted to picking by
 * itself, and reading an absent field as OFF would silently change which
 * account bills — the exact class of bug this module exists to kill.
 */
export function poolPickStateOf(preferences: TraePoolPreferences | undefined): PoolPickState {
  return {
    enabled: preferences?.enabled === true,
    autoSelect: preferences?.autoSelect !== false,
  }
}

/** The writes of a manual switch, computed from the saved state. */
export interface AccountSwitchPlan {
  /** The panel the switch applies to. */
  panel: TraePanel
  /** The account the user picked. */
  accountId: string
  /** The `'accounts'` value to write. */
  accounts: Record<string, unknown>
  /**
   * The `'regions'` value to write, or undefined when the pool is not
   * overruling the binding (then the binding alone is enough).
   */
  regions: Record<string, unknown> | undefined
  /** Whether this switch turns the pool's automatic picking off. */
  disabledAutoSelect: boolean
}

/**
 * Plan a manual switch from the saved settings.
 *
 * `value` is the whole settings section (what `settingsScope.getSnapshot().value`
 * returns). The plan is READ-ONLY: nothing is written here, so the caller can
 * show the user what the switch will do before doing it.
 */
export function planAccountSwitch(value: unknown, panel: TraePanel, accountId: string): AccountSwitchPlan {
  const configured = configuredAccountsOf(value)
  // The other panels' bindings are carried over: `accounts` is one map, and
  // writing only this panel's key would drop the rest of it.
  const accounts: Record<string, unknown> = { ...configured, [panel]: accountId }
  const preferences = regionPoolOf(value, panel)
  if (!poolOverridesBinding(poolPickStateOf(preferences))) {
    return { panel, accountId, accounts, regions: undefined, disabledAutoSelect: false }
  }
  // Everything the pool knows is carried over; only the automatic picking is
  // turned off. Membership, the automatic check-in and the target model are
  // the user's own choices and must survive a switch untouched.
  return {
    panel,
    accountId,
    accounts,
    regions: nextRegionPool(value, panel, { ...preferences, autoSelect: false }),
    disabledAutoSelect: true,
  }
}

/**
 * One settings field write, with the read-back check the card does everywhere.
 *
 * The shape of `writeSettingsField` in `./TraeUsageCard.tsx`, passed IN so this
 * module stays free of the card (and of the card's React tree).
 */
export type SettingsFieldWrite = (
  field: string,
  value: unknown,
  landed: (readBack: unknown) => boolean,
) => Promise<void>

/**
 * Perform the plan's writes, in the plan's order.
 *
 * Each write is read-back checked: a write the Host accepts but does not
 * persist must NOT be reported as a successful switch — the user would see the
 * account change and then watch it change back.
 */
export async function applyAccountSwitch(write: SettingsFieldWrite, plan: AccountSwitchPlan): Promise<void> {
  if (plan.regions !== undefined) {
    await write('regions', plan.regions, readBack => regionPoolOf(readBack, plan.panel).autoSelect === false)
  }
  await write('accounts', plan.accounts, readBack => configuredAccountsOf(readBack)[plan.panel] === plan.accountId)
}
