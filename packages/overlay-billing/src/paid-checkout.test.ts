import assert from 'node:assert/strict'
import test from 'node:test'
import { StripeBillingProvider, type StripeCheckoutSession, type StripeSubscription } from './adapters/stripe-billing-provider'
import type { PaidInvoice } from './paid-invoice'

function fixture() {
  const invoice: PaidInvoice = { id: 'in_paid', status: 'paid', currency: 'usd', amount_paid: 800, billing_reason: 'subscription_create',
    customer: 'cus_paid', parent: { subscription_details: { subscription: 'sub_paid' } },
    lines: { has_more: false, data: [{ quantity: 8, period: { start: 1000, end: 2000 }, pricing: { price_details: { price: 'price_paid' } },
      parent: { subscription_item_details: { proration: false } } }] } }
  const subscription: StripeSubscription = { id: 'sub_paid', status: 'active', customer: 'cus_paid', latest_invoice: invoice,
    items: { data: [{ price: { id: 'price_paid' }, quantity: 8, current_period_start: 1000, current_period_end: 2000 }] } }
  const session: StripeCheckoutSession = { id: 'cs_paid', url: null, status: 'complete', payment_status: 'paid', mode: 'subscription', customer: 'cus_paid', subscription,
    metadata: { kind: 'paid_plan', billingAccountId: 'ba_paid', workspaceId: 'ws_paid', userId: 'original_admin' } }
  const provider = new StripeBillingProvider({ stripe: {
    checkout: { sessions: { async create() { return session }, async retrieve(_id, options) {
      assert.deepEqual(options?.expand, ['subscription.latest_invoice'])
      return session
    } } }, billingPortal: { sessions: { async create() { return { id: 'portal', url: 'https://stripe.test/portal' } } } },
  }, baseUrl: 'https://overlay.test', paidPlanPriceId: 'price_paid', normalizePlanAmountCents: value => value })
  const verify = () => provider.verifyCheckoutSession({ sessionId: 'cs_paid', kind: 'paid_plan', billingAccountId: 'ba_paid', workspaceId: 'ws_paid', userId: 'another_admin' })
  return { session, subscription, invoice, verify }
}

test('checkout verification binds a complete paid invoice to this workspace subscription and period', async () => {
  const result = await fixture().verify()
  assert.equal(result.planAmountCents, 800)
  assert.equal(result.paidInvoiceId, 'in_paid')
  assert.equal(result.paidPeriodStart, 1_000_000)
  assert.equal(result.paidPeriodEnd, 2_000_000)
})

test('success URLs, trialing status and paid-looking metadata are insufficient without funded evidence', async () => {
  const pending = fixture(); pending.session.payment_status = 'unpaid'
  await assert.rejects(pending.verify(), /Payment not completed/)
  const trial = fixture(); trial.subscription.status = 'trialing'
  await assert.rejects(trial.verify(), /not active/)
  const missing = fixture(); missing.subscription.latest_invoice = 'in_unexpanded'
  await assert.rejects(missing.verify(), /invoice has not been confirmed/)
  const unpaid = fixture(); unpaid.invoice.amount_paid = 0
  await assert.rejects(unpaid.verify(), /invoice has not been confirmed/)
  const stale = fixture(); stale.subscription.items!.data![0]!.current_period_start = 2000
  await assert.rejects(stale.verify(), /period is not funded/)
})

test('a coupon that covers the whole first month activates the plan (Stripe reports it as paid)', async () => {
  const gift = fixture()
  gift.invoice.amount_paid = 0
  await assert.rejects(gift.verify(), /invoice has not been confirmed/)
  Object.assign(gift.invoice, { total: 0, amount_due: 0, total_discount_amounts: [{ amount: 800 }] })
  assert.equal((await gift.verify()).planAmountCents, 800)
})

test('a foreign workspace, customer, subscription or price cannot activate billing', async () => {
  const foreignWorkspace = fixture(); foreignWorkspace.session.metadata!.workspaceId = 'other_workspace'
  await assert.rejects(foreignWorkspace.verify(), /Session mismatch/)
  const foreignCustomer = fixture(); foreignCustomer.invoice.customer = 'other_customer'
  await assert.rejects(foreignCustomer.verify(), /invoice has not been confirmed/)
  const foreignSubscription = fixture(); foreignSubscription.invoice.parent!.subscription_details!.subscription = 'other_sub'
  await assert.rejects(foreignSubscription.verify(), /invoice has not been confirmed/)
  const foreignPrice = fixture(); foreignPrice.subscription.items!.data![0]!.price!.id = 'other_price'
  await assert.rejects(foreignPrice.verify(), /Unexpected subscription price/)
})

function trialFixture(status = 'trialing', change: Partial<StripeSubscription> = {}) {
  const created: Record<string, unknown>[] = []
  const updates: unknown[][] = []
  const subscription: StripeSubscription = { id: 'sub_trial', status, metadata: { billingAccountId: 'ba_paid' }, ...change }
  const session: StripeCheckoutSession = { id: 'cs_trial', url: 'https://stripe.test/checkout', status: 'complete', mode: 'subscription',
    payment_status: 'no_payment_required', subscription: 'sub_trial',
    metadata: { kind: 'paid_plan', trial: 'true', billingAccountId: 'ba_paid', workspaceId: 'ws_paid' } }
  const provider = new StripeBillingProvider({ stripe: {
    checkout: { sessions: { async create(params) { created.push(params); return session }, async retrieve() { return session } } },
    billingPortal: { sessions: { async create() { return { id: 'portal', url: 'https://stripe.test/portal' } } } },
    subscriptions: { async retrieve() { return subscription }, async cancel() {},
      async update(...args) { updates.push(args); return subscription } },
  }, baseUrl: 'https://overlay.test', paidPlanPriceId: 'price_paid' })
  return { provider, created, updates, session }
}

test('trial checkout always saves a card, charges nothing yet and says what happens next', async () => {
  const { provider, created } = trialFixture()
  const checkout = { userId: 'user', planAmountCents: 800, topUpAmountCents: 800 }
  await provider.createCheckoutSession({ ...checkout, trialDays: 3 })
  await provider.createCheckoutSession(checkout)
  const [trial, plain] = created as Array<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(trial!.subscription_data.trial_period_days, 3)
  assert.equal(trial!.subscription_data.metadata.trial, 'true')
  assert.deepEqual(trial!.subscription_data.trial_settings, { end_behavior: { missing_payment_method: 'cancel' } })
  assert.equal(trial!.payment_method_collection, 'always')
  assert.deepEqual(trial!.payment_method_types, ['card'])
  assert.deepEqual(trial!.wallet_options, { link: { display: 'never' } })
  assert.equal(plain!.wallet_options, undefined)
  assert.equal(trial!.allow_promotion_codes, undefined)
  assert.match(trial!.custom_text.submit.message, /won't be charged today.*3 days.*\$8 a month/)
  assert.equal(plain!.subscription_data.trial_period_days, undefined)
  assert.equal(plain!.subscription_data.metadata.trial, undefined)
  assert.equal(plain!.allow_promotion_codes, true)
})

test('a trial checkout is never evidence of payment, and belongs to one workspace', async () => {
  const { provider, session } = trialFixture()
  const verify = (workspaceId = 'ws_paid') => provider.verifyCheckoutSession({ sessionId: 'cs_trial', kind: 'paid_plan', billingAccountId: 'ba_paid', workspaceId, userId: 'user' })
  assert.deepEqual(await verify(), { providerSessionId: 'cs_trial', providerSubscriptionId: 'sub_trial', trial: true })
  await assert.rejects(verify('ws_other'), /Session mismatch/)
  session.status = 'open'
  await assert.rejects(verify(), /Payment not completed/)
})

test('ending a trial early charges the full price, only for that account and only while it is a trial', async () => {
  const end = (f: ReturnType<typeof trialFixture>, billingAccountId = 'ba_paid') => f.provider.endTrialNow({ subscriptionId: 'sub_trial', billingAccountId })
  const trial = trialFixture()
  await assert.rejects(end(trial, 'ba_other'), /mismatch/)
  assert.deepEqual(trial.updates, [])
  assert.equal(await end(trial), 'charged')
  assert.deepEqual(trial.updates[0]!.slice(0, 2), ['sub_trial', { trial_end: 'now', proration_behavior: 'none', payment_behavior: 'error_if_incomplete' }])
  assert.match((trial.updates[0]![2] as { idempotencyKey: string }).idempotencyKey, /^overlay_end_trial_sub_trial_\d+$/)
  const active = trialFixture('active')
  assert.equal(await end(active), 'over')
  // Canceled in Stripe before our webhook arrives.
  for (const change of [{ cancel_at_period_end: true }, { cancel_at: 2_000 }]) {
    const canceled = trialFixture('trialing', change)
    assert.equal(await end(canceled), 'canceled')
    assert.deepEqual(canceled.updates, [])
  }
  assert.deepEqual(active.updates, [])
})

test('a new plan checkout closes the workspace’s other open one, and does not open if that fails', async () => {
  const calls: string[] = []
  const open = [{ id: 'cs_plan', mode: 'subscription' }, { id: 'cs_topup', mode: 'payment' }] as StripeCheckoutSession[]
  let paying = false
  const provider = new StripeBillingProvider({ stripe: {
    checkout: { sessions: {
      async create() { calls.push('create'); return { id: 'cs_new', url: 'https://stripe.test/checkout' } },
      async list(params) { assert.deepEqual(params, { customer: 'cus_1', status: 'open', limit: 100 }); return { data: open } },
      async expire(id) { if (paying) throw new Error('being paid'); calls.push(`expire ${id}`) },
    } },
    billingPortal: { sessions: { async create() { return { id: 'portal', url: 'https://stripe.test/portal' } } } },
    customers: { async create() { return { id: 'cus_1' } }, async retrieve() { return { id: 'cus_1' } } },
  }, baseUrl: 'https://overlay.test', paidPlanPriceId: 'price_paid' })
  const checkout = () => provider.createCheckoutSession({ userId: 'user', billingAccountId: 'ba_paid', planAmountCents: 800, topUpAmountCents: 800 })
  await checkout()
  assert.deepEqual(calls, ['expire cs_plan', 'create'])
  paying = true
  await assert.rejects(checkout(), /being paid/)
  assert.deepEqual(calls, ['expire cs_plan', 'create'])
})

test('changing plan settles the difference now and accepts a subscription from before workspace billing', async () => {
  const updates: Array<{ id: string; params: Record<string, unknown> }> = []
  const make = (metadata: Record<string, string>) => new StripeBillingProvider({ stripe: {
    checkout: { sessions: { async create() { throw new Error('unused') }, async retrieve() { throw new Error('unused') } } },
    billingPortal: { sessions: { async create() { return { id: 'portal', url: 'https://stripe.test/portal' } } } },
    subscriptions: {
      async retrieve(id: string) { return { id, status: 'active', metadata, items: { data: [{ id: 'si_1', quantity: 8 }] } } },
      async update(id: string, params: Record<string, unknown>) { updates.push({ id, params }); return { id, status: 'active' } },
    },
  } as never, baseUrl: 'https://overlay.test', paidPlanPriceId: 'price_paid', normalizePlanAmountCents: value => value })
  const change = (metadata: Record<string, string>) => make(metadata).changePlan({ subscriptionId: 'sub_1', billingAccountId: 'ba_1', planTier: 'teams', planAmountCents: 5_000 })
  assert.deepEqual(await change({ billingAccountId: 'ba_1' }), { planAmountCents: 5_000, quantity: 50, status: 'active' })
  assert.equal(updates[0]?.params.proration_behavior, 'always_invoice')
  // Started before workspace billing: no billingAccountId yet, so Change plan adds it.
  await change({ userId: 'person_1' })
  assert.equal((updates[1]?.params.metadata as Record<string, string>).billingAccountId, 'ba_1')
  assert.equal((updates[1]?.params.metadata as Record<string, string>).overlayPlanTier, 'teams')
  await assert.rejects(change({ billingAccountId: 'ba_other' }), /Subscription mismatch/)
  assert.equal(updates.length, 2)
})
