import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const stripe = vi.hoisted(() => ({
  subscriptions: { retrieve: vi.fn(), cancel: vi.fn() },
  invoices: { voidInvoice: vi.fn() },
}))
vi.mock('stripe', () => ({ default: class { subscriptions = stripe.subscriptions; invoices = stripe.invoices } }))

const modules = import.meta.glob('./**/*.ts')
const secret = 'workspace-trial-test-secret'
const activate = makeFunctionReference<'action'>('billing/cardTrialsNode:activateByServer')
const cancelRunning = makeFunctionReference<'action'>('billing/cardTrialsNode:cancelUnpaidByServer')
const archive = makeFunctionReference<'mutation'>('collaboration/workspaces:archiveByServer')
const deleteAccount = makeFunctionReference<'mutation'>('auth/users:deleteUserAccountByServer')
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
  for (const mock of [stripe.subscriptions.retrieve, stripe.subscriptions.cancel, stripe.invoices.voidInvoice]) mock.mockReset()
  stripe.subscriptions.cancel.mockResolvedValue({})
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

async function fixture() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    for (const userId of ['user-a', 'user-b']) await ctx.db.insert('subscriptions', { userId })
    for (const n of [1, 2]) await ctx.db.insert('workspaces', { workspaceId: `ws-${n}`, kind: 'organization', name: `WS ${n}`, slug: `ws-${n}`,
      status: 'active', createdAt: 1, updatedAt: 1 })
    for (const n of [1, 2]) await ctx.db.insert('billingAccounts', { billingAccountId: `ba-${n}`, scope: 'workspace', workspaceId: `ws-${n}`,
      status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 })
  })
  return t
}

function subscription(id: string, n = 1, userId = 'user-a', card: Card = {}, extra: Record<string, unknown> = {}) {
  return { id, status: 'trialing', customer: `cus-${n}`, created: START, trial_end: TRIAL_END, cancel_at_period_end: false, cancel_at: null,
    metadata: { billingAccountId: `ba-${n}`, userId, trial: 'true' },
    default_payment_method: { card: { fingerprint: 'card-1', funding: 'credit', ...card } },
    latest_invoice: { id: 'in-zero', status: 'paid', amount_paid: 0 },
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

test('a trial that would charge a bank account is canceled, even when the customer has a card saved', async () => {
  for (const method of [{ type: 'link' }, { type: 'us_bank_account' }, { type: 'card', card: { funding: 'credit' } }]) {
    const t = await fixture()
    const customer = { id: 'cus-1', invoice_settings: { default_payment_method: { card: { fingerprint: 'card-1', funding: 'credit' } } } }
    expect(await begin(t, subscription('sub-1', 1, 'user-a', {}, { default_payment_method: method, customer }))).toEqual({ outcome: 'refused', reason: 'not_card' })
    expect((await rows(t)).plan).toMatchObject({ planKind: 'free', status: 'canceled', trialRefused: 'not_card' })
    expect((await rows(t)).cards).toHaveLength(0)
  }
  expect(stripe.subscriptions.cancel).toHaveBeenCalledTimes(3)
})

test('the customer’s default card counts only when the subscription has none, and the check waits when neither is set', async () => {
  const t = await fixture()
  const customer = { id: 'cus-1', invoice_settings: { default_payment_method: null as unknown } }
  const pending = subscription('sub-1', 1, 'user-a', {}, { default_payment_method: null, customer })
  await expect(begin(t, pending)).rejects.toThrow('trial_payment_method_not_ready')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  customer.invoice_settings.default_payment_method = { card: { fingerprint: 'card-1', funding: 'credit' } }
  expect(await run(t)).toEqual({ outcome: 'started' })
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

const cancel = (t: T, target: Record<string, string>) => t.action(cancelRunning, { serverSecret: secret, ...target })

test('deleting the person or archiving the workspace cancels a trial, never a paid plan', async () => {
  for (const target of [{ userId: 'user-a' }, { workspaceId: 'ws-1' }]) {
    const t = await fixture()
    expect(await cancel(t, target)).toEqual({ canceled: false })
    await begin(t)
    expect(await cancel(t, { userId: 'user-b' })).toEqual({ canceled: false })
    stripe.subscriptions.cancel.mockRejectedValueOnce(new Error('Stripe unavailable'))
    await expect(cancel(t, target)).rejects.toThrow('Stripe unavailable')
    expect((await rows(t)).plan).toMatchObject({ status: 'trialing' })
    expect(await cancel(t, target)).toEqual({ canceled: true })
    // Saved at once, so the deletion or archive that follows doesn't wait for Stripe's webhook.
    expect((await rows(t)).plan).toMatchObject({ status: 'canceled', planKind: 'free' })
  }
  const t = await fixture()
  await begin(t)
  await paid(t, TRIAL_END + 3_700, TRIAL_END)
  stripe.subscriptions.cancel.mockClear()
  for (const target of [{ userId: 'user-a' }, { workspaceId: 'ws-1' }]) expect(await cancel(t, target)).toEqual({ canceled: false })
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test('a trial is still canceled while Stripe collects its first payment, and after that payment fails', async () => {
  const waiting = await fixture()
  await begin(waiting)
  await updated(waiting, TRIAL_END, activeFrom(TRIAL_END))
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1', 1, 'user-a', {}, { ...activeFrom(TRIAL_END), latest_invoice: { id: 'in-1', status: 'draft', amount_paid: 0 } }))
  expect(await cancel(waiting, { userId: 'user-a' })).toEqual({ canceled: true })
  expect(stripe.invoices.voidInvoice).not.toHaveBeenCalled()

  const declined = await fixture()
  await begin(declined)
  await updated(declined, TRIAL_END, activeFrom(TRIAL_END))
  await failed(declined, TRIAL_END + 3_700)
  const open = subscription('sub-1', 1, 'user-a', {}, { ...activeFrom(TRIAL_END), status: 'past_due', latest_invoice: { id: 'in-1', status: 'open', amount_paid: 0 } })
  stripe.subscriptions.retrieve.mockResolvedValue(open)
  stripe.subscriptions.cancel.mockClear()
  // A payment in progress can't be voided, so nothing is canceled and the deletion stops.
  stripe.invoices.voidInvoice.mockRejectedValueOnce(new Error('payment in progress'))
  await expect(cancel(declined, { userId: 'user-a' })).rejects.toThrow('payment in progress')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  expect(await cancel(declined, { userId: 'user-a' })).toEqual({ canceled: true })
  expect(stripe.invoices.voidInvoice).toHaveBeenCalledWith('in-1')
})

test('a first payment that has just gone through stops the deletion instead of canceling a paid plan', async () => {
  const t = await fixture()
  await begin(t)
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-1', 1, 'user-a', {}, { ...activeFrom(TRIAL_END), latest_invoice: { id: 'in-1', status: 'paid', amount_paid: 800 } }))
  await expect(cancel(t, { userId: 'user-a' })).rejects.toThrow('trial_payment_being_confirmed')
  expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
})

test('an account or workspace with an unpaid trial cannot be deleted or archived until it is canceled', async () => {
  const t = await fixture()
  const principal = await t.run((ctx) => ctx.db.insert('workspacePrincipals', { principalId: 'p-1', workspaceId: 'ws-1', type: 'human', userId: 'user-a',
    displayName: 'A', createdAt: 1, updatedAt: 1 } as never))
  expect(principal).toBeTruthy()
  await begin(t)
  const archiveIt = () => t.mutation(archive, { serverSecret: secret, workspaceId: 'ws-1', archivedByPrincipalId: 'p-1', now: Date.now() })
  await expect(archiveIt()).rejects.toThrow('WORKSPACE_HAS_UNPAID_TRIAL')
  await expect(t.mutation(deleteAccount, { serverSecret: secret, userId: 'user-a' })).rejects.toThrow('account_has_unpaid_trial')
  await cancel(t, { workspaceId: 'ws-1' })
  expect(await archiveIt()).toMatchObject({ status: 'archived' })
  await t.mutation(deleteAccount, { serverSecret: secret, userId: 'user-a' })
  // The card is still remembered, so a new account can't use it for another trial.
  expect((await rows(t)).cards).toHaveLength(1)
})

test('a checkout finished after its workspace is archived, or its account deleted, starts nothing and is canceled', async () => {
  const archived = await fixture()
  await archived.run(async (ctx) => {
    const workspace = await ctx.db.query('workspaces').withIndex('by_workspaceId', (q) => q.eq('workspaceId', 'ws-1')).unique()
    await ctx.db.patch(workspace!._id, { status: 'archived' })
  })
  expect(await begin(archived)).toEqual({ outcome: 'ended' })
  expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub-1')
  expect((await rows(archived)).balance?.institutionalGrantMicros ?? 0).toBe(0)

  const deleted = await fixture()
  await deleted.mutation(deleteAccount, { serverSecret: secret, userId: 'user-a' })
  expect(await begin(deleted)).toMatchObject({ outcome: 'refused' })
  expect(stripe.subscriptions.cancel).toHaveBeenCalledTimes(2)
})

test('returning from checkout still says why after the webhook has refused the trial, until a plan is paid for', async () => {
  const t = await fixture()
  await begin(t)
  await begin(t, subscription('sub-2', 2, 'user-b'), 2)
  stripe.subscriptions.retrieve.mockResolvedValue(subscription('sub-2', 2, 'user-b', {}, { status: 'canceled' }))
  expect(await run(t, 2, 'sub-2')).toEqual({ outcome: 'refused', reason: 'card_used' })
  await t.mutation(processEvent, { event: { id: 'evt-new-plan', type: 'invoice.paid', created: START + 100, data: { object: {
    id: 'in-new', status: 'paid', currency: 'usd', amount_paid: 800, billing_reason: 'subscription_create', customer: 'cus-2',
    parent: { subscription_details: { subscription: 'sub-3', metadata: { billingAccountId: 'ba-2' } } },
    lines: { has_more: false, data: [{ quantity: 8, period: { start: START + 100, end: START + 100 + MONTH },
      pricing: { price_details: { price: 'price_paid' } }, parent: { subscription_item_details: { proration: false } } }] } } } } })
  const { plan, balance } = await rows(t, 2)
  expect(plan).toMatchObject({ status: 'active', providerSubscriptionId: 'sub-3' })
  expect(plan?.trialRefused).toBeUndefined()
  expect(balance).toMatchObject(full)
})

test.each([300, 800])('subscribing again after a canceled plan adds the full credit, with %i cents of the old plan used', async (cents) => {
  const t = await fixture()
  await begin(t)
  await paid(t, TRIAL_END + 3_700, TRIAL_END)
  await spend(t, cents, 'op-old-plan')
  // $8 bought separately, with $5 left, is kept.
  await t.run(async (ctx) => {
    const balance = await ctx.db.query('billingAccountBalances').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', 'ba-1')).unique()
    await ctx.db.patch(balance!._id, { topUpPurchasedMicros: 8_000_000, topUpBalanceMicros: 5_000_000, usedMicros: balance!.usedMicros + 3_000_000 })
  })
  const later = TRIAL_END + 10 * 86_400
  await event(t, 'customer.subscription.deleted', later, subscription('sub-1', 1, 'user-a', {}, { status: 'canceled' }))
  await t.mutation(processEvent, { event: { id: `evt-again-${cents}`, type: 'invoice.paid', created: later + 100, data: { object: {
    id: 'in-again', status: 'paid', currency: 'usd', amount_paid: 800, billing_reason: 'subscription_create', customer: 'cus-1',
    parent: { subscription_details: { subscription: 'sub-again', metadata: { billingAccountId: 'ba-1' } } },
    lines: { has_more: false, data: [{ quantity: 8, period: { start: later, end: later + MONTH },
      pricing: { price_details: { price: 'price_paid' } }, parent: { subscription_item_details: { proration: false } } }] } } } } })
  expect((await rows(t)).balance).toMatchObject({ includedMicros: 8_000_000, allowanceUsedMicros: 0, usedMicros: 3_000_000, topUpBalanceMicros: 5_000_000 })
  vi.setSystemTime((later + 200) * 1000)
  expect(await allowed(t)).toBe(true)
})
