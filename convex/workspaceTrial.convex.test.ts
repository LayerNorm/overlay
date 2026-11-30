import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const stripe = vi.hoisted(() => ({
  subscriptions: { retrieve: vi.fn(), cancel: vi.fn() },
  paymentMethods: { list: vi.fn() },
}))
vi.mock('stripe', () => ({ default: class { subscriptions = stripe.subscriptions; paymentMethods = stripe.paymentMethods } }))

const modules = import.meta.glob('./**/*.ts')
const secret = 'workspace-trial-test-secret'
const activate = makeFunctionReference<'action'>('billing/cardTrialsNode:activateByServer')
const cancelRunning = makeFunctionReference<'action'>('billing/cardTrialsNode:cancelRunningByServer')
const available = makeFunctionReference<'query'>('billing/cardTrials:availableByServer')
const recordBatch = makeFunctionReference<'mutation'>('platform/usage:recordBatch')
const gate = makeFunctionReference<'query'>('billing/providerBudget:providerBudgetGate')
const processEvent = makeFunctionReference<'mutation'>('billing/stripeWebhooks:processEventInternal')

const START = 1_800_000_000
const TRIAL_END = START + 3 * 86_400
const MONTH = 30 * 86_400
type Card = { fingerprint?: string; funding?: string }
type T = Awaited<ReturnType<typeof fixture>>

beforeEach(() => {
  vi.useFakeTimers({ now: START * 1000, toFake: ['Date'] })
  vi.stubEnv('INTERNAL_API_SECRET', secret)
  vi.stubEnv('STRIPE_SECRET_KEY', 'test-fixture-not-a-secret')
  vi.stubEnv('STRIPE_PAID_UNIT_PRICE_ID', 'price_paid')
  vi.stubEnv('DEV_STRIPE_PAID_UNIT_PRICE_ID', 'price_paid')
  for (const mock of [stripe.subscriptions.retrieve, stripe.subscriptions.cancel, stripe.paymentMethods.list]) mock.mockReset()
  stripe.subscriptions.cancel.mockResolvedValue({})
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

async function fixture() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    for (const userId of ['user-a', 'user-b']) await ctx.db.insert('subscriptions', { userId })
    for (const n of [1, 2]) await ctx.db.insert('billingAccounts', { billingAccountId: `ba-${n}`, scope: 'workspace', workspaceId: `ws-${n}`,
      status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 })
  })
  return t
}

function subscription(id: string, n = 1, userId = 'user-a', card: Card = {}, extra: Record<string, unknown> = {}) {
  return { id, status: 'trialing', customer: `cus-${n}`, created: START, trial_end: TRIAL_END, cancel_at_period_end: false, cancel_at: null,
    metadata: { billingAccountId: `ba-${n}`, userId, trial: 'true' },
    default_payment_method: { card: { fingerprint: 'card-1', funding: 'credit', ...card } },
    items: { data: [{ price: { id: 'price_paid' }, quantity: 8, current_period_start: START, current_period_end: TRIAL_END }] }, ...extra }
}
const run = (t: T, n = 1, stripeSubscriptionId = 'sub-1') => t.action(activate, { serverSecret: secret, billingAccountId: `ba-${n}`, stripeSubscriptionId })
async function begin(t: T, value = subscription('sub-1'), n = 1) {
  stripe.subscriptions.retrieve.mockResolvedValue(value)
  return await run(t, n, value.id)
}
const rows = (t: T, n = 1) => t.run(async (ctx) => ({
  plan: await ctx.db.query('billingAccountSubscriptions').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', `ba-${n}`)).unique(),
  balance: await ctx.db.query('billingAccountBalances').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', `ba-${n}`)).unique(),
  cards: await ctx.db.query('billingTrialCards').collect(),
}))
const spend = (t: T, cents: number, operationId: string) => t.mutation(recordBatch, {
  serverSecret: secret, userId: 'user-a', workspaceId: 'ws-1', operationId,
  events: [{ type: 'agent', modelId: 'test-model', cost: cents, timestamp: Date.now() }],
})
const allowed = async (t: T) => (await t.query(gate, { userId: 'user-a', workspaceId: 'ws-1' })).allowed
let sequence = 0
const event = (t: T, type: string, created: number, object: unknown) => t.mutation(processEvent, { event: { id: `evt-${++sequence}`, type, created, data: { object } } })
const updated = (t: T, created: number, extra: Record<string, unknown>) => event(t, 'customer.subscription.updated', created, subscription('sub-1', 1, 'user-a', {}, extra))
const activeFrom = (start: number) => ({ status: 'active', items: { data: [{ price: { id: 'price_paid' }, quantity: 8, current_period_start: start, current_period_end: start + MONTH }] } })
const paid = (t: T, created: number, start: number, reason = 'subscription_cycle') => event(t, 'invoice.paid', created, {
  id: `in-${start}`, status: 'paid', currency: 'usd', amount_paid: 800, billing_reason: reason, customer: 'cus-1',
  parent: { subscription_details: { subscription: 'sub-1', metadata: { billingAccountId: 'ba-1' } } },
  lines: { has_more: false, data: [{ quantity: 8, period: { start, end: start + MONTH },
    pricing: { price_details: { price: 'price_paid' } }, parent: { subscription_item_details: { proration: false } } }] },
})
const failed = (t: T, created: number) => event(t, 'invoice.payment_failed', created, { id: 'in-failed', customer: 'cus-1',
  parent: { subscription_details: { subscription: 'sub-1', metadata: { billingAccountId: 'ba-1' } } } })
const full = { includedMicros: 8_000_000, institutionalGrantMicros: 0, usedMicros: 0, allowanceUsedMicros: 0 }

test('a checked card starts a $1 trial once, and work stops when the credit is used', async () => {
  const t = await fixture()
  // Stripe saying "trialing" adds no credit by itself.
  await updated(t, START, {})
  expect(await allowed(t)).toBe(false)
  expect(await begin(t)).toEqual({ outcome: 'started' })
  expect(await run(t)).toEqual({ outcome: 'started' })
  const { plan, balance, cards } = await rows(t)
  expect(plan).toMatchObject({ planKind: 'paid', status: 'trialing', trialSubscriptionId: 'sub-1', trialEndsAt: TRIAL_END * 1000, planAmountCents: 800 })
  expect(balance).toMatchObject({ institutionalGrantMicros: 1_000_000, includedMicros: 0 })
  // Only a hash of Stripe's card fingerprint is kept.
  expect(cards).toHaveLength(1)
  expect(cards[0]!.cardHash).toMatch(/^[0-9a-f]{64}$/)
  expect(await allowed(t)).toBe(true)
  await spend(t, 140, 'op-1')
  expect((await rows(t)).balance).toMatchObject({ usedMicros: 1_000_000 })
  expect(await allowed(t)).toBe(false)
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test.each([
  ['card_used', 'user-b', {}],
  ['person_used', 'user-a', { fingerprint: 'card-2' }],
  ['prepaid_card', 'user-b', { fingerprint: 'card-2', funding: 'prepaid' }],
] as const)('a second trial is canceled without a charge or credit: %s', async (reason, userId, card) => {
  const t = await fixture()
  await begin(t)
  expect(await begin(t, subscription('sub-2', 2, userId, card), 2)).toEqual({ outcome: 'refused', reason })
  expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub-2')
  const second = await rows(t, 2)
  expect(second.plan).toMatchObject({ planKind: 'free', status: 'canceled', trialRefused: reason })
  expect(second.balance?.institutionalGrantMicros ?? 0).toBe(0)
  expect(second.cards).toHaveLength(1)
  // A late event from Stripe doesn't reopen it, and the first trial is untouched.
  await event(t, 'customer.subscription.updated', START + 5, subscription('sub-2', 2, userId, card))
  expect((await rows(t, 2)).plan).toMatchObject({ planKind: 'free', status: 'canceled' })
  expect((await rows(t)).plan).toMatchObject({ status: 'trialing' })
})

test('a refused trial that Stripe could not cancel is canceled on the next try', async () => {
  const t = await fixture()
  await begin(t)
  stripe.subscriptions.cancel.mockRejectedValueOnce(new Error('Stripe unavailable'))
  await expect(begin(t, subscription('sub-2', 2, 'user-b'), 2)).rejects.toThrow('Stripe unavailable')
  expect(await run(t, 2, 'sub-2')).toEqual({ outcome: 'refused', reason: 'card_used' })
  expect(stripe.subscriptions.cancel).toHaveBeenCalledTimes(2)
})

test('a second subscription for the same workspace is canceled, and a paid plan never is', async () => {
  const t = await fixture()
  await begin(t)
  expect(await begin(t, subscription('sub-other', 1, 'user-b', { fingerprint: 'card-2' }))).toEqual({ outcome: 'ended' })
  expect(stripe.subscriptions.cancel.mock.calls).toEqual([['sub-other']])
  stripe.subscriptions.cancel.mockClear()

  // Paid for before its card was checked: Stripe's earlier answer still says it's a trial.
  const paidFirst = await fixture()
  await updated(paidFirst, START, {})
  await updated(paidFirst, START + 60, activeFrom(START + 60))
  await paid(paidFirst, START + 61, START + 60, 'subscription_update')
  expect(await begin(paidFirst)).toEqual({ outcome: 'ended' })
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  expect((await rows(paidFirst)).plan).toMatchObject({ status: 'active', planKind: 'paid' })
})

test('events for another backend or a mismatched subscription change nothing', async () => {
  const t = await fixture()
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1'))
  expect(await t.action(activate, { serverSecret: secret, billingAccountId: 'ba-elsewhere', stripeSubscriptionId: 'sub-1' })).toEqual({ outcome: 'ended' })
  expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled()
  await expect(run(t, 2)).rejects.toThrow('trial_subscription_mismatch')
  await expect(t.action(activate, { serverSecret: 'wrong', billingAccountId: 'ba-1', stripeSubscriptionId: 'sub-1' })).rejects.toThrow()
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test('a trial turns into a paid plan with its full credit, and stays usable while Stripe takes the first payment', async () => {
  const t = await fixture()
  await begin(t)
  await spend(t, 40, 'op-1')
  await updated(t, TRIAL_END, activeFrom(TRIAL_END))
  expect((await rows(t)).plan).toMatchObject({ status: 'trialing' })
  expect(await allowed(t)).toBe(true)
  await paid(t, TRIAL_END + 3_700, TRIAL_END)
  const after = await rows(t)
  expect(after.plan).toMatchObject({ status: 'active', planKind: 'paid', trialGrantMicros: 0, paidInvoiceId: `in-${TRIAL_END}` })
  expect(after.balance).toMatchObject(full)
  // Late or repeated events don't reopen the trial or add credit.
  await updated(t, TRIAL_END + 3_700, {})
  await paid(t, TRIAL_END + 3_701, TRIAL_END)
  expect((await rows(t)).plan).toMatchObject({ status: 'active' })
  expect((await rows(t)).balance).toEqual(after.balance)
})

test.each(['update first', 'payment first', 'payment older'])('paying early adds the plan’s full credit, whatever order Stripe’s events arrive in: %s', async (order) => {
  const t = await fixture()
  await begin(t)
  await spend(t, 100, 'op-1')
  const now = START + 3_600
  if (order === 'payment first') {
    await paid(t, now, now, 'subscription_update')
    await updated(t, now, activeFrom(now))
  } else {
    await updated(t, order === 'payment older' ? now + 1 : now, activeFrom(now))
    await paid(t, now, now, 'subscription_update')
  }
  expect((await rows(t)).plan).toMatchObject({ status: 'active', planKind: 'paid' })
  expect((await rows(t)).balance).toMatchObject(full)
})

test('a failed first payment stops work, and paying later starts the plan', async () => {
  const t = await fixture()
  await begin(t)
  await updated(t, TRIAL_END, activeFrom(TRIAL_END))
  await failed(t, TRIAL_END + 3_700)
  expect((await rows(t)).plan).toMatchObject({ status: 'past_due' })
  expect(await allowed(t)).toBe(false)
  await paid(t, TRIAL_END + 90_000, TRIAL_END)
  expect((await rows(t)).plan).toMatchObject({ status: 'active' })
  expect((await rows(t)).balance).toMatchObject(full)
})

test('a canceled trial says so until it ends, then stops, and never comes back', async () => {
  const t = await fixture()
  await begin(t)
  await updated(t, START + 60, { cancel_at: TRIAL_END })
  expect((await rows(t)).plan).toMatchObject({ status: 'trialing', cancelAtPeriodEnd: true })
  expect(await allowed(t)).toBe(true)
  await event(t, 'customer.subscription.deleted', TRIAL_END, subscription('sub-1', 1, 'user-a', {}, { status: 'canceled' }))
  expect((await rows(t)).plan).toMatchObject({ status: 'canceled', planKind: 'free' })
  expect(await allowed(t)).toBe(false)
  for (const userId of ['user-a', 'user-b']) expect(await t.query(available, { serverSecret: secret, workspaceId: 'ws-1', userId })).toBe(false)
})

test('a trial is offered before any plan, even after checkout was opened, and only to someone who has not had one', async () => {
  const t = await fixture()
  const ask = (workspaceId: string, userId: string) => t.query(available, { serverSecret: secret, workspaceId, userId })
  expect(await ask('ws-1', 'user-a')).toBe(true)
  expect(await ask('ws-new', 'user-a')).toBe(true)
  expect(await ask('ws-1', 'stranger')).toBe(false)
  await t.run((ctx) => ctx.db.insert('billingAccountSubscriptions', { billingAccountId: 'ba-1', provider: 'stripe', providerCustomerId: 'cus-1',
    planKind: 'free', planVersion: 'variable_v2', planAmountCents: 0, markupBasisPoints: 2500, status: 'active',
    autoTopUpEnabled: false, autoTopUpAmountCents: 0, createdAt: 1, updatedAt: 1 }))
  expect(await ask('ws-1', 'user-a')).toBe(true)
  await begin(t)
  expect(await ask('ws-2', 'user-a')).toBe(false)
  expect(await ask('ws-2', 'user-b')).toBe(true)
})

test('deleting the person or archiving the workspace cancels a running trial, never a paid plan', async () => {
  const t = await fixture()
  const cancel = (target: Record<string, string>) => t.action(cancelRunning, { serverSecret: secret, ...target })
  expect(await cancel({ userId: 'user-a' })).toEqual({ canceled: false })
  await begin(t)
  expect(await cancel({ userId: 'user-b' })).toEqual({ canceled: false })
  expect(await cancel({ userId: 'user-a' })).toEqual({ canceled: true })
  expect(await cancel({ workspaceId: 'ws-1' })).toEqual({ canceled: true })
  stripe.subscriptions.cancel.mockRejectedValueOnce(new Error('Stripe unavailable'))
  await expect(cancel({ userId: 'user-a' })).rejects.toThrow('Stripe unavailable')
  await paid(t, TRIAL_END + 3_700, TRIAL_END)
  stripe.subscriptions.cancel.mockClear()
  expect(await cancel({ workspaceId: 'ws-1' })).toEqual({ canceled: false })
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})
