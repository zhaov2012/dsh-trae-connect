/**
 * The ONE rule set behind the check-in cell.
 *
 * WHY THIS FILE EXISTS — the same question ("can this account still claim
 * today's check-in?") is asked by the pool row and by the roster row, and each
 * used to answer it from a different read. The two answers could disagree, and
 * the pool row showed the mixture: 「读取失败」 with a live button beside it.
 *
 * The rules therefore live in ONE pure function (`src/client/checkin-verdict.ts`),
 * and this file pins the ORDER of those rules — the order is the contract:
 * a refused credential outranks a failed read, a failed read outranks a stale
 * measurement, and nothing that reports "we could not read this" may offer an
 * action that implies we did read it (docs/HANDOFF.md:107).
 *
 * Every fact here is a measurement, never a derived value, and `undefined` always
 * means "not measured". That distinction is pinned too: 「没读到」 and 「读到但没
 * 签到」 are different statements and must not collapse into one line.
 */
import { describe, expect, it } from 'vitest'
import { checkinVerdict } from '../src/client/checkin-verdict.ts'

describe('the check-in verdict', () => {
  it('1. a refused credential: sign in again, and offer nothing', () => {
    const verdict = checkinVerdict({
      signInRequired: true,
      // A stale measurement must not survive: it is what used to make a dead
      // account claim 「已签到」 for a day it never claimed.
      checkedIn: true,
      enabled: true,
      credits: 100,
    })
    expect(verdict.stateKey).toBe('row.checkinSignInRequired')
    expect(verdict.tone).toBe('signin')
    expect(verdict.showButton).toBe(false)
  })

  it('2. a failed read: say why, and offer nothing', () => {
    const verdict = checkinVerdict({
      readFailedReason: 'upstream refused the read',
      checkedIn: true,
      enabled: true,
      credits: 100,
    })
    expect(verdict.stateKey).toBe('row.poolCheckinUnavailable')
    expect(verdict.tone).toBe('unknown')
    // The reason is the only thing the user can do with that cell, so it rides
    // on hover.
    expect(verdict.title).toBe('upstream refused the read')
    expect(verdict.showButton).toBe(false)
  })

  it('3. already checked in today: nothing left to claim', () => {
    const verdict = checkinVerdict({ checkedIn: true, enabled: true, credits: 100 })
    expect(verdict.stateKey).toBe('row.poolCheckedIn')
    expect(verdict.tone).toBe('ok')
    expect(verdict.showButton).toBe(false)
  })

  it('4. the machine already spent today: on this account, or on another one', () => {
    const onThisAccount = checkinVerdict({ checkedIn: false, deviceCheckedIn: true, enabled: true, credits: 100 })
    const onAnotherAccount = checkinVerdict({ checkedIn: false, deviceSpent: true, enabled: true, credits: 100 })
    for (const verdict of [onThisAccount, onAnotherAccount]) {
      expect(verdict.stateKey).toBe('row.poolDeviceUsed')
      expect(verdict.tone).toBe('device')
      expect(verdict.showButton).toBe(false)
    }
  })

  it('5. today offers no check-in: a button, but dead', () => {
    const verdict = checkinVerdict({ checkedIn: false, enabled: false, credits: 100 })
    expect(verdict.showButton).toBe(true)
    expect(verdict.buttonDisabled).toBe(true)
    // A dead button must not wear a reward: 「签到 +100」 on a button that
    // cannot be pressed reads as a bug.
    expect(verdict.buttonKey).toBe('row.checkinClaim')
    expect(verdict.buttonParams).toBeUndefined()
    expect(verdict.buttonTitleKey).toBe('row.checkinDisabled')
  })

  it('6. otherwise: a button that works, wearing the reward', () => {
    const verdict = checkinVerdict({ checkedIn: false, enabled: true, credits: 100 })
    expect(verdict.showButton).toBe(true)
    expect(verdict.buttonDisabled).toBe(false)
    expect(verdict.buttonKey).toBe('row.checkinClaimWith')
    expect(verdict.buttonParams).toEqual({ reward: '100' })
    expect(verdict.buttonTitleKey).toBe('row.checkinReward')
  })

  it('tells 「没读到」 apart from 「读到但没签到」', () => {
    // Nothing was measured: the cell must NOT claim the account has not
    // checked in — it does not know that.
    const notMeasured = checkinVerdict({ enabled: true, credits: 100 })
    expect(notMeasured.stateKey).toBe('row.poolCheckinUnknown')
    expect(notMeasured.tone).toBe('unknown')

    // Measured, and the answer is "not yet".
    const measured = checkinVerdict({ checkedIn: false, enabled: true, credits: 100 })
    expect(measured.stateKey).toBe('row.poolNotCheckedIn')
    expect(measured.tone).toBe('no')
  })

  it('keeps the order: a refused credential outranks a failed read', () => {
    const verdict = checkinVerdict({ signInRequired: true, readFailedReason: 'upstream refused the read' })
    expect(verdict.stateKey).toBe('row.checkinSignInRequired')
    expect(verdict.title).toBeUndefined()
  })

  it('keeps the order: a failed read outranks a stale measurement', () => {
    const verdict = checkinVerdict({ readFailedReason: 'upstream refused the read', checkedIn: true })
    expect(verdict.stateKey).toBe('row.poolCheckinUnavailable')
  })

  it('keeps the order: an already-claimed row outranks the device budget', () => {
    const verdict = checkinVerdict({ checkedIn: true, deviceSpent: true })
    expect(verdict.stateKey).toBe('row.poolCheckedIn')
  })

  it('offers a working button when nothing was measured but today offers a check-in', () => {
    // A row whose check-in block never arrived has no figure, but it may still
    // be claimable: the button is there and it works, and the state line says
    // 「未知」 rather than claiming the account did not check in.
    const verdict = checkinVerdict({ enabled: true, credits: 100 })
    expect(verdict.showButton).toBe(true)
    expect(verdict.buttonDisabled).toBe(false)
  })

  it('shows no reward when the host does not report one', () => {
    const verdict = checkinVerdict({ checkedIn: false, enabled: true })
    expect(verdict.buttonKey).toBe('row.checkinClaim')
    expect(verdict.buttonParams).toBeUndefined()
    expect(verdict.buttonTitleParams).toBeUndefined()
  })
})
