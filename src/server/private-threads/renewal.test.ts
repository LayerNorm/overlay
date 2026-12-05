import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceExecutionAccess } from '@/shared/billing/execution-access'
import { privateThreadRenewalRefusal, privateThreadRenewalSchema } from './renewal'

const active = { planKind: 'paid', status: 'active', paidPeriodStart: 1, paidPeriodEnd: Number.MAX_SAFE_INTEGER }
const billing = (over: Partial<Parameters<typeof workspaceExecutionAccess>[0]> = {}) => ({
  inspect: async ({ checkBudget }: { checkBudget: true }) => ({
    access: workspaceExecutionAccess({ billingEnabled: true, accountStatus: 'active', subscription: active, remainingCents: 500, totalCents: 1_000, checkBudget, ...over }),
  }),
})
const ask = (over: Partial<Parameters<typeof privateThreadRenewalRefusal>[0]> = {}, deps = billing()) =>
  privateThreadRenewalRefusal({ renewal: { userId: 'user-1' }, userId: 'user-1', workspaceId: 'ws-1', tier: 'model', ...over }, deps)

test('the same person in a paid workspace with budget may go on', async () => {
  assert.equal(await ask(), null)
  assert.equal(await ask({ renewal: { userId: 'user-1', tier: 'paid' }, tier: 'paid' }), null)
})

test('another account, an unpaid or suspended workspace and under 2% of the budget are refused', async () => {
  assert.equal((await ask({ userId: 'user-2' }))?.code, 'account_changed')
  assert.equal((await ask({}, billing({ subscription: null })))?.code, 'subscription_required')
  assert.equal((await ask({}, billing({ accountStatus: 'suspended' })))?.code, 'billing_suspended')
  assert.equal((await ask({}, billing({ remainingCents: 19 })))?.code, 'budget_exhausted')
  assert.equal(await ask({}, billing({ remainingCents: 20 })), null)
  const tools = await ask({ renewal: { userId: 'user-1', tier: 'paid' }, tier: 'paid' }, billing({ remainingCents: 0 }))
  assert.deepEqual([tools?.status, tools?.code], [402, 'budget_exhausted'])
  assert.match(tools!.message, /less than 2%/)
})

test('tools stop when the plan changes mid-turn, and the free tier renews without a budget', async () => {
  const free = { renewal: { userId: 'user-1', tier: 'free' as const }, tier: 'free' as const }
  const spent = billing({ subscription: null, remainingCents: 0 })
  assert.equal(await ask(free, spent), null)
  assert.equal((await ask({ ...free, userId: 'user-2' }, spent))?.code, 'account_changed')
  assert.equal((await ask({ ...free, renewal: { userId: 'user-1', tier: 'paid' } }, spent))?.code, 'plan_changed')
  assert.equal((await ask({ ...free, tier: 'none' }, spent))?.code, 'plan_changed')
  assert.equal((await ask({ ...free, renewal: { userId: 'user-1' } }))?.code, 'plan_changed')
})

test('Free’s own connection renews without a plan or budget, but only for the same person', async () => {
  const spent = billing({ subscription: null, remainingCents: 0 })
  assert.equal(await ask({ tier: 'free_model' }, spent), null)
  assert.equal((await ask({ tier: 'free_model', userId: 'user-2' }, spent))?.code, 'account_changed')
  assert.equal((await ask({ tier: 'model' }, spent))?.code, 'subscription_required')
})

test('a renewal carries nothing else', () => {
  assert.equal(privateThreadRenewalSchema.safeParse({ userId: 'u', tier: 'paid' }).success, true)
  for (const value of [{}, { userId: '' }, { userId: 'u', expiresAt: 1 }, { userId: 'u', token: 'x' }, { userId: 'u', tier: 'other' }]) {
    assert.equal(privateThreadRenewalSchema.safeParse(value).success, false)
  }
})
