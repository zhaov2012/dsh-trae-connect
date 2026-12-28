/**
 * ONE verdict for the daily check-in cell, shared by the pool row and the roster row.
 *
 * WHY THIS FILE EXISTS — the same question ("can this account still claim today's
 * check-in?") is asked in two places, and each place used to answer it from a
 * DIFFERENT read:
 *
 *  - the POOL row ({@link AccountPool}) drew it from the server's pool projection,
 *    `status.pool.accounts[]` — the Host's own view of that account;
 *  - the ROSTER row ({@link TraeAccountPanel}) drew it from the per-account read
 *    the card pulls (`status.accounts` + `accountStatusByRegion`).
 *
 * Two reads of one account can disagree, and the pool row showed the mixture:
 * 「读取失败」 with a live button beside it, 「已签到」 with a clickable button
 * beside it. A cell that says "we could not read this" must not also offer an
 * action that implies we did read it (docs/HANDOFF.md:107).
 *
 * So both rows ask THIS function now, and each row feeds it the facts from its
 * OWN read. The pool row is judged by the pool's read ALONE — it never looks at
 * the roster read any more; the roster row is judged by the per-account read.
 * What the two SHARE is the RULE, not the data.
 *
 * The function is pure and React-free on purpose: it is the only place that knows
 * the order of the rules, so the order cannot drift between the two surfaces, and
 * it is unit-testable without a DOM.
 */

/**
 * What was MEASURED about one account's check-in today.
 *
 * Only measured facts live here — nothing derived, nothing inferred. `undefined`
 * always means "not measured", never "measured as false"; that distinction is
 * what keeps 「没读到」 apart from 「读到但没签到」.
 */
export interface CheckinFacts {
  /**
   * The credential was REFUSED upstream (the stored token is gone): the user has
   * to sign in again, and nothing can be claimed until they do.
   */
  signInRequired?: boolean | undefined
  /**
   * The check-in READ failed, and this is why.
   *
   * A present value means the read failed. The credential may still be fine — this
   * is not a verdict on it — but the cell has no figure, so it may not offer an
   * action either.
   */
  readFailedReason?: string | undefined
  /** Checked in today. `undefined` = not measured (NOT the same as `false`). */
  checkedIn?: boolean | undefined
  /** THIS machine already spent today's check-in ON THIS ACCOUNT. */
  deviceCheckedIn?: boolean | undefined
  /**
   * THIS machine already spent today's check-in ON ANOTHER ACCOUNT (the shared
   * device budget is gone for the day).
   */
  deviceSpent?: boolean | undefined
  /** Today offers a check-in at all. `false` = today offers none. */
  enabled?: boolean | undefined
  /** What one check-in is worth today, in credits. */
  credits?: number | undefined
}

/** The locale key of the state line in the cell. */
export type CheckinStateKey =
  | 'row.checkinSignInRequired'
  | 'row.poolCheckinUnavailable'
  | 'row.poolCheckedIn'
  | 'row.poolDeviceUsed'
  | 'row.poolCheckinUnknown'
  | 'row.poolNotCheckedIn'

/**
 * The tone of the state line, as the pool table's class suffix
 * (`dsm-trae-pool-checkin-<tone>`).
 */
export type CheckinTone = 'signin' | 'unknown' | 'ok' | 'device' | 'no'

/** The locale key of the button's label. */
export type CheckinButtonKey = 'row.checkinClaim' | 'row.checkinClaimWith' | 'row.checkinClaiming'

/** The locale key of the button's tooltip. */
export type CheckinButtonTitleKey = 'row.checkinDisabled' | 'row.checkinReward' | 'row.checkinClaim'

/** How one cell must be drawn. */
export interface CheckinVerdict {
  /** The state line's locale key. */
  stateKey: CheckinStateKey
  /** The state line's tone. */
  tone: CheckinTone
  /**
   * The state line's own tooltip. Only the failed read has one: the reason the
   * read failed is the only thing the user can do with that cell.
   */
  title?: string | undefined
  /** Whether the cell offers a check-in button at all. */
  showButton: boolean
  /** Whether that button is disabled. */
  buttonDisabled: boolean
  /** The button's label locale key. */
  buttonKey: CheckinButtonKey
  /** The button's label parameters (the reward). */
  buttonParams?: Record<string, unknown> | undefined
  /** The button's tooltip locale key. */
  buttonTitleKey: CheckinButtonTitleKey
  /** The button's tooltip parameters (the reward). */
  buttonTitleParams?: Record<string, unknown> | undefined
}

/**
 * Format the reward the way the pool table formats every other number.
 *
 * Same rule as the card's `formatNumber`: one decimal at most, grouped by the
 * reader's locale. A reward is a credit figure, so it must not print as `100.00`
 * beside a balance that prints as `100`.
 */
function formatReward(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
}

/**
 * The one rule set, in one order.
 *
 * The order is the point, and it must not be rearranged:
 *
 *  1. the credential was refused — 「需重新登录」, no button (a click could only
 *     be refused upstream);
 *  2. the read failed — 「读取失败」 with the reason on hover, no button (a cell
 *     with no figure may not offer an action that implies a figure);
 *  3. already checked in today — 「已签到」, no button (there is nothing to claim);
 *  4. this machine already spent today's check-in — 「本设备今日已用」, no button
 *     (the day's budget is gone, whoever spent it);
 *  5. today offers no check-in — a button, but disabled;
 *  6. otherwise — a button that works.
 *
 * Rules 1-4 all end in "no button" for the same reason: a control next to a cell
 * that reports an unclaimed outcome promises something the card cannot deliver.
 * Rule 5 keeps the button because the cell still has to say what would happen.
 */
export function checkinVerdict(facts: CheckinFacts): CheckinVerdict {
  const reward = facts.credits === undefined ? undefined : formatReward(facts.credits)

  // 1) A rejected credential: the only thing the user can do about it is sign in.
  if (facts.signInRequired === true) {
    return {
      stateKey: 'row.checkinSignInRequired',
      tone: 'signin',
      showButton: false,
      buttonDisabled: false,
      buttonKey: 'row.checkinClaim',
      buttonTitleKey: 'row.checkinDisabled',
    }
  }
  // 2) A failed read: say why, offer nothing.
  if (facts.readFailedReason !== undefined) {
    return {
      stateKey: 'row.poolCheckinUnavailable',
      tone: 'unknown',
      title: facts.readFailedReason,
      showButton: false,
      buttonDisabled: false,
      buttonKey: 'row.checkinClaim',
      buttonTitleKey: 'row.checkinDisabled',
    }
  }
  // 3) Already claimed today: nothing left to claim.
  if (facts.checkedIn === true) {
    return {
      stateKey: 'row.poolCheckedIn',
      tone: 'ok',
      showButton: false,
      buttonDisabled: false,
      buttonKey: 'row.checkinClaim',
      buttonTitleKey: 'row.checkinDisabled',
    }
  }
  // 4) The day's device budget is gone, whoever spent it.
  if (facts.deviceCheckedIn === true || facts.deviceSpent === true) {
    return {
      stateKey: 'row.poolDeviceUsed',
      tone: 'device',
      showButton: false,
      buttonDisabled: false,
      buttonKey: 'row.checkinClaim',
      buttonTitleKey: 'row.checkinDisabled',
    }
  }
  // 5/6) There is something to claim. A disabled button must not wear a reward:
  // 「签到 +100」 on a button that cannot be pressed reads as a bug, so the label
  // drops the number exactly when the button is dead.
  const disabled = facts.enabled === false
  const measured = facts.checkedIn === false
  return {
    // 「没读到」 (not measured) and 「读到但没签到」 (measured, not claimed) are
    // different statements and must not collapse into one line.
    stateKey: measured ? 'row.poolNotCheckedIn' : 'row.poolCheckinUnknown',
    tone: measured ? 'no' : 'unknown',
    showButton: true,
    buttonDisabled: disabled,
    buttonKey: disabled || reward === undefined ? 'row.checkinClaim' : 'row.checkinClaimWith',
    buttonParams: disabled || reward === undefined ? undefined : { reward },
    buttonTitleKey: disabled ? 'row.checkinDisabled' : reward === undefined ? 'row.checkinClaim' : 'row.checkinReward',
    buttonTitleParams: disabled || reward === undefined ? undefined : { reward },
  }
}
