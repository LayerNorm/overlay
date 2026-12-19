import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'app-store-test-secret'
beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })
const upsert = makeFunctionReference<'mutation'>('billing/accountSubscriptions:upsertByServer')
const fund = makeFunctionReference<'mutation'>('billing/accountSubscriptions:fundPaidPeriodByServer')
const resolve = makeFunctionReference<'query'>('billing/accountSubscriptions:resolveAccountIdByProviderReferenceByServer')
const plan = makeFunctionReference<'query'>('billing/accountSubscriptions:getByServer')

const DAY = 24 * 60 * 60 * 1000
const token = '1b4e28ba-2fa1-41d2-883f-0016d3cca427'
const subscriptionId = 'apple:2000000000000001'

async function fixture() {
  const t = convexTest(schema, modules)
  await t.run(async ctx => {
    await ctx.db.insert('billingAccounts', { billingAccountId: 'ba-apple', scope: 'workspace', workspaceId: 'ws-apple',
      status: 'active', pricingVersion: 'markup_25_v1', markupBasisPoints: 2500, createdAt: 1, updatedAt: 1 })
  })
  return t
}

/** What `applyAppleTransaction` sends for a live App Store period. */
async function applyPeriod(t: ReturnType<typeof convexTest>, args: { transactionId: string; start: number; amountCents?: number; tier?: 'personal' | 'teams' }) {
  const amountCents = args.amountCents ?? 800
  await t.mutation(upsert, {
    billingAccountId: 'ba-apple', serverSecret: secret, provider: 'apple', stripeCustomerId: token,
    stripeSubscriptionId: subscriptionId, stripePriceId: 'com.layernorm.overlay_mobile.personal.monthly', stripeQuantity: 1,
    planKind: 'paid', planAmountCents: amountCents, planTier: args.tier ?? 'personal', status: 'active',
    currentPeriodStart: args.start, currentPeriodEnd: args.start + 30 * DAY, providerEventCreatedAt: args.start,
  })
  return await t.mutation(fund, {
    billingAccountId: 'ba-apple', serverSecret: secret, stripeCustomerId: token, stripeSubscriptionId: subscriptionId,
    paidInvoiceId: `apple:${args.transactionId}`, paidPeriodStart: args.start, paidPeriodEnd: args.start + 30 * DAY, amountCents,
  }) as { applied: boolean }
}

const balance = (t: ReturnType<typeof convexTest>) => t.run(async ctx => await ctx.db.query('billingAccountBalances').first())

describe('App Store subscriptions fund a workspace like Stripe invoices', () => {
  test('a purchase funds the plan once, and the subscription is found by its App Store id', async () => {
    const t = await fixture()
    expect(await applyPeriod(t, { transactionId: 't1', start: 10 * DAY })).toEqual({ applied: true })
    expect(await applyPeriod(t, { transactionId: 't1', start: 10 * DAY })).toEqual({ applied: false })
    expect(await balance(t)).toMatchObject({ includedMicros: 8_000_000, mode: 'budgeted' })
    expect(await t.query(plan, { billingAccountId: 'ba-apple', serverSecret: secret }))
      .toMatchObject({ provider: 'apple', planKind: 'paid', planTier: 'personal', status: 'active', paidPeriodStart: 10 * DAY })
    expect(await t.query(resolve, { provider: 'apple', providerSubscriptionId: subscriptionId, serverSecret: secret })).toBe('ba-apple')
    expect(await t.query(resolve, { provider: 'stripe', providerSubscriptionId: subscriptionId, serverSecret: secret })).toBeNull()
  })

  test('a renewal resets the period, and an older period never applies again', async () => {
    const t = await fixture()
    await applyPeriod(t, { transactionId: 't1', start: 10 * DAY })
    await t.run(async ctx => {
      const row = await ctx.db.query('billingAccountBalances').first()
      await ctx.db.patch(row!._id, { usedMicros: 5_000_000, allowanceUsedMicros: 5_000_000 })
    })
    expect(await applyPeriod(t, { transactionId: 't2', start: 40 * DAY })).toEqual({ applied: true })
    expect(await balance(t)).toMatchObject({ includedMicros: 8_000_000, usedMicros: 0, allowanceUsedMicros: 0 })
    expect(await applyPeriod(t, { transactionId: 't1', start: 10 * DAY })).toEqual({ applied: false })
    expect(await t.query(plan, { billingAccountId: 'ba-apple', serverSecret: secret })).toMatchObject({ paidPeriodStart: 40 * DAY })
  })

  test('an expired subscription ends the plan, and resubscribing with the same App Store id funds it again', async () => {
    const t = await fixture()
    await applyPeriod(t, { transactionId: 't1', start: 10 * DAY })
    await t.mutation(upsert, { billingAccountId: 'ba-apple', serverSecret: secret, provider: 'apple',
      stripeSubscriptionId: subscriptionId, planKind: 'free', planAmountCents: 0, status: 'canceled', providerEventCreatedAt: 41 * DAY })
    expect(await t.query(plan, { billingAccountId: 'ba-apple', serverSecret: secret })).toMatchObject({ planKind: 'free', status: 'canceled' })
    expect(await applyPeriod(t, { transactionId: 't9', start: 90 * DAY, amountCents: 5_000, tier: 'teams' })).toEqual({ applied: true })
    expect(await t.query(plan, { billingAccountId: 'ba-apple', serverSecret: secret }))
      .toMatchObject({ planKind: 'paid', planTier: 'teams', planAmountCents: 5_000, status: 'active' })
    expect(await balance(t)).toMatchObject({ includedMicros: 50_000_000 })
  })

  test('a canceled Stripe subscription still never comes back', async () => {
    const t = await fixture()
    await t.mutation(upsert, { billingAccountId: 'ba-apple', serverSecret: secret, stripeSubscriptionId: 'sub_web',
      planKind: 'paid', planAmountCents: 800, status: 'active', currentPeriodStart: DAY, providerEventCreatedAt: 1 })
    await t.mutation(upsert, { billingAccountId: 'ba-apple', serverSecret: secret, stripeSubscriptionId: 'sub_web',
      planKind: 'free', planAmountCents: 0, status: 'canceled', providerEventCreatedAt: 2 })
    expect(await t.mutation(upsert, { billingAccountId: 'ba-apple', serverSecret: secret, stripeSubscriptionId: 'sub_web',
      planKind: 'paid', planAmountCents: 800, status: 'active', providerEventCreatedAt: 3 })).toMatchObject({ applied: false })
  })
})
