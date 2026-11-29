import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'workspace-trial-test-secret'
const startTrial = makeFunctionReference<'mutation'>('billing/accountSubscriptions:startWorkspaceTrialByServer')
const recordBatch = makeFunctionReference<'mutation'>('platform/usage:recordBatch')
const gate = makeFunctionReference<'query'>('billing/providerBudget:providerBudgetGate')
const processEvent = makeFunctionReference<'mutation'>('billing/stripeWebhooks:processEventInternal')

beforeEach(() => {
  vi.stubEnv('INTERNAL_API_SECRET', secret)
  vi.stubEnv('STRIPE_PAID_UNIT_PRICE_ID', 'price_paid')
  vi.stubEnv('DEV_STRIPE_PAID_UNIT_PRICE_ID', 'price_paid')
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

async function fixture() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    for (const userId of ['user-a', 'user-b']) await ctx.db.insert('subscriptions', { userId })
  })
  return t
}
const start = (t: Awaited<ReturnType<typeof fixture>>, workspaceId: string, userId = 'user-a') =>
  t.mutation(startTrial, { serverSecret: secret, workspaceId, userId })
const state = (t: Awaited<ReturnType<typeof fixture>>, workspaceId = 'ws-1') => t.run(async (ctx) => {
  const account = await ctx.db.query('billingAccounts').withIndex('by_workspaceId', (q) => q.eq('workspaceId', workspaceId)).unique()
  const id = account?.billingAccountId ?? ''
  return {
    id,
    subscription: await ctx.db.query('billingAccountSubscriptions').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', id)).unique(),
    balance: await ctx.db.query('billingAccountBalances').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', id)).unique(),
  }
})
const spend = (t: Awaited<ReturnType<typeof fixture>>, cents: number, operationId: string) => t.mutation(recordBatch, {
  serverSecret: secret, userId: 'user-a', workspaceId: 'ws-1', operationId,
  events: [{ type: 'agent', modelId: 'test-model', cost: cents, timestamp: Date.now() }],
})

const paidInvoice = (billingAccountId: string, period: number) => ({ id: 'evt-paid', type: 'invoice.paid', created: period, data: { object: {
  id: 'in-first', status: 'paid', currency: 'usd', amount_paid: 800, billing_reason: 'subscription_create', customer: 'cus-trial',
  parent: { subscription_details: { subscription: 'sub-trial', metadata: { billingAccountId } } },
  lines: { has_more: false, data: [{ quantity: 8, period: { start: period, end: period + 2_592_000 },
    pricing: { price_details: { price: 'price_paid' } }, parent: { subscription_item_details: { proration: false } } }] },
} } })

test('a person gets one $1 trial, however many workspaces they create', async () => {
  const t = await fixture()
  expect(await start(t, 'ws-1')).toEqual({ started: true })
  expect(await start(t, 'ws-1')).toEqual({ started: false })
  expect(await start(t, 'ws-2')).toEqual({ started: false })
  expect((await state(t)).balance).toMatchObject({ institutionalGrantMicros: 1_000_000, includedMicros: 0, usedMicros: 0 })
  expect((await state(t, 'ws-2')).subscription).toBeNull()
})

test('a workspace gets one trial, whoever asks, and none without an account record', async () => {
  const t = await fixture()
  await start(t, 'ws-1')
  expect(await start(t, 'ws-1', 'user-b')).toEqual({ started: false })
  expect(await start(t, 'ws-3', 'unknown-user')).toEqual({ started: false })
  // Being refused does not use up the second person's own trial.
  expect(await start(t, 'ws-2', 'user-b')).toEqual({ started: true })
})

test('trial credit pays for usage, has no end date and stops at $1', async () => {
  const t = await fixture()
  await start(t, 'ws-1')
  await spend(t, 40, 'op-1')
  expect((await state(t)).balance).toMatchObject({ usedMicros: 400_000 })
  const check = () => t.query(gate, { userId: 'user-a', workspaceId: 'ws-1' })
  expect(await check()).toMatchObject({ allowed: true })
  expect((await state(t)).subscription?.currentPeriodEnd).toBeUndefined()
  // Still usable, and still charged, long after it started.
  vi.useFakeTimers({ now: Date.now() + 365 * 24 * 60 * 60 * 1000, toFake: ['Date'] })
  expect(await check()).toMatchObject({ allowed: true })
  // A last call that costs more than what is left takes only the rest.
  await spend(t, 90, 'op-2')
  expect((await state(t)).balance).toMatchObject({ usedMicros: 1_000_000 })
  expect(await check()).toMatchObject({ allowed: false })
})

test('the first paid invoice replaces the trial, so the plan starts with its full credit', async () => {
  const t = await fixture()
  await start(t, 'ws-1')
  await spend(t, 100, 'op-1')
  const { id } = await state(t)
  const period = Math.floor(Date.now() / 1000) + 60
  const event = paidInvoice(id, period)
  await t.mutation(processEvent, { event })
  const after = await state(t)
  expect(after.subscription).toMatchObject({ provider: 'stripe', planKind: 'paid', status: 'active', trialGrantMicros: 0, paidInvoiceId: 'in-first' })
  expect(after.balance).toMatchObject({ includedMicros: 8_000_000, institutionalGrantMicros: 0, usedMicros: 0, allowanceUsedMicros: 0 })
  await t.mutation(processEvent, { event: { ...event, id: 'evt-paid-again' } })
  expect((await state(t)).balance).toEqual(after.balance)
  expect(await start(t, 'ws-1', 'user-b')).toEqual({ started: false })
})

test('an unpaid or failed checkout leaves the trial running', async () => {
  const t = await fixture()
  await start(t, 'ws-1')
  const before = await state(t)
  const created = Math.floor(Date.now() / 1000)
  for (const [id, type, status] of [['evt-1', 'customer.subscription.created', 'incomplete'], ['evt-2', 'customer.subscription.updated', 'incomplete_expired']]) {
    await t.mutation(processEvent, { event: { id, type, created, data: { object: { id: 'sub-unpaid', customer: 'cus-trial', status,
      metadata: { billingAccountId: before.id }, items: { data: [{ price: { id: 'price_paid' }, quantity: 8, current_period_start: created, current_period_end: created + 2_592_000 }] } } } } })
  }
  await t.mutation(processEvent, { event: { id: 'evt-3', type: 'invoice.payment_failed', created, data: { object: {
    id: 'in-failed', customer: 'cus-trial', parent: { subscription_details: { subscription: 'sub-unpaid', metadata: { billingAccountId: before.id } } } } } } })
  expect((await state(t)).subscription).toEqual(before.subscription)
})

test('upgrading keeps top-ups bought during a trial, spent and unspent', async () => {
  const t = await fixture()
  await start(t, 'ws-1')
  const { id, balance } = await state(t)
  // $1 of trial credit and an $8 top-up, of which $5 was spent: $1 from the trial, $4 from the top-up.
  await t.run((ctx) => ctx.db.patch(balance!._id, { usedMicros: 5_000_000, allowanceUsedMicros: 1_000_000, topUpPurchasedMicros: 8_000_000, topUpBalanceMicros: 4_000_000 }))
  await t.mutation(processEvent, { event: paidInvoice(id, Math.floor(Date.now() / 1000) + 60) })
  const after = (await state(t)).balance!
  expect(after).toMatchObject({ includedMicros: 8_000_000, institutionalGrantMicros: 0, usedMicros: 4_000_000, allowanceUsedMicros: 0, topUpBalanceMicros: 4_000_000 })
  const byTotal = after.includedMicros + after.institutionalGrantMicros + after.topUpPurchasedMicros - after.usedMicros
  const bySource = after.includedMicros + after.institutionalGrantMicros - after.allowanceUsedMicros + after.topUpBalanceMicros
  expect(byTotal).toBe(bySource)
})
