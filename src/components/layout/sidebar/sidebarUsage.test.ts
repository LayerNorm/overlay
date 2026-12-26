import assert from 'node:assert/strict'
import test from 'node:test'
import { allowancePercent, allowanceTone, allowancePeriod, creditLabel, percentLabel, periodLabel } from './sidebarUsage'
import type { SidebarEntitlements } from './SidebarUsageMeters'

const day = 86_400_000
const start = Date.UTC(2026, 3, 1)
const end = start + 30 * day
const now = start + 9 * day
const plan: SidebarEntitlements = {
  tier: 'pro', status: 'active', planKind: 'paid', paidPeriodStart: start, paidPeriodEnd: end,
  billingPeriodEnd: new Date(end).toISOString(), cancelAtPeriodEnd: false,
  allowanceTotalCents: 800, allowanceUsedCents: 496, creditsTotal: 10, creditsUsed: 496,
  dailyUsage: { ask: 0, agent: 0, write: 0 }, overlayStorageBytesLimit: 0, overlayStorageBytesUsed: 0,
}

test('allowance is separate from the spendable balance, reservations and top-ups', () => {
  assert.equal(allowancePercent(plan), 62)
  const spent = { ...plan, allowanceUsedCents: 800, topUpBalanceCents: 200, budgetRemainingCents: 150 }
  assert.equal(allowancePercent(spent), 100)
  assert.equal(creditLabel(spent.budgetRemainingCents), (1500).toLocaleString() + ' credits')
  assert.equal(creditLabel(0.1), '1 credit')
  assert.equal(creditLabel(0.001), '<1 credit')
  assert.equal(creditLabel(undefined), null)
})

test('handles legacy balances, missing limits, fractional percentages and invalid values', () => {
  assert.equal(allowancePercent({ ...plan, allowanceTotalCents: undefined, allowanceUsedCents: undefined }), 49.6)
  assert.equal(allowancePercent({ ...plan, allowanceTotalCents: 0 }), null)
  assert.equal(allowancePercent({ ...plan, allowancePercentUsed: NaN }), null)
  assert.equal(allowancePercent({ ...plan, allowancePercentUsed: 102 }), 100)
  assert.equal(allowancePercent({ ...plan, allowancePercentUsed: -3 }), 0)
  assert.equal(percentLabel(0.1), '<1%')
  assert.equal(percentLabel(99.9), '>99%')
  assert.equal(percentLabel(100), '100%')
  assert.equal(percentLabel(62.5), '63%')
  assert.equal(percentLabel(62.5, true), '37%')
  assert.equal(percentLabel(99.8, true), '<1%')
  assert.equal(allowanceTone(79.9), 'default')
  assert.equal(allowanceTone(80), 'warning')
  assert.equal(allowanceTone(100), 'exhausted')
})

test('shows a reset and elapsed time only for an aligned active period', () => {
  const period = allowancePeriod(plan, 62, now)
  assert.deepEqual(period, { label: 'Resets', end, elapsed: 30 })
  assert.match(periodLabel(period)!, /^Resets /)
  assert.equal(allowancePeriod(plan, 40, now)?.elapsed, 30)
  assert.equal(allowancePeriod(plan, 39.9, now)?.elapsed, undefined)
  assert.equal(allowancePeriod(plan, 62, start + day - 1)?.elapsed, undefined)
  assert.equal(allowancePeriod(plan, 100, now)?.elapsed, undefined)
  for (const patch of [{ cancelAtPeriodEnd: true }, { cancelAtPeriodEnd: undefined }, { billingPeriodEnd: '' }, { paidPeriodStart: undefined }]) {
    assert.equal(allowancePeriod({ ...plan, ...patch }, 62, now)?.label, 'Period ends')
  }
  assert.equal(allowancePeriod({ ...plan, billingPeriodEnd: new Date(end + day).toISOString() }, 62, now)?.elapsed, undefined)
})

test('one-time trials, stale periods and payment problems never promise a reset', () => {
  const trial = { ...plan, status: 'trialing', trialEndsAt: now + day }
  assert.deepEqual(allowancePeriod(trial, 95, now), { label: 'Trial ends', end: now + day })
  assert.equal(allowancePeriod(trial, 95, now + day), null)
  assert.equal(allowancePeriod(plan, 80, end), null)
  for (const status of ['canceled', 'past_due', 'trialing']) {
    assert.equal(allowancePeriod({ ...plan, status }, 80, now), null)
  }
})
