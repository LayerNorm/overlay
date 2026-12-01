import { v } from 'convex/values'
import type { Doc } from '../_generated/dataModel'
import { internalMutation, internalQuery } from '../_generated/server'
import { canceledPlanCreditPatch, ensureEmptyBalance } from './accountModel'
import { closingPlans, isAbandoned, isLivePlan } from './lib/closingPlans'

const closingAccount = v.object({
  billingAccountId: v.string(),
  stripeCustomerId: v.optional(v.string()),
  stripeSubscriptionId: v.optional(v.string()),
  unpaidTrialOnly: v.boolean(),
  /** Overlay already has no plan here, so an object Stripe no longer has can't still be charging. */
  ended: v.boolean(),
})

const toClose = (plan: Doc<'billingAccountSubscriptions'>, unpaidTrialOnly = false) => ({
  billingAccountId: plan.billingAccountId,
  ...(plan.providerCustomerId ? { stripeCustomerId: plan.providerCustomerId } : {}),
  ...(plan.providerSubscriptionId ? { stripeSubscriptionId: plan.providerSubscriptionId } : {}),
  unpaidTrialOnly,
  ended: plan.planKind === 'free',
})

/** The Stripe customers and subscriptions to close before a person is deleted or a workspace archived. */
export const listInternal = internalQuery({
  args: { userId: v.optional(v.string()), workspaceId: v.optional(v.string()) },
  returns: v.array(closingAccount),
  handler: async (ctx, args) => (await closingPlans(ctx, args)).map(({ plan, unpaidTrialOnly }) => toClose(plan, unpaidTrialOnly)),
})

export const getInternal = internalQuery({
  args: { billingAccountId: v.string() },
  returns: v.union(closingAccount, v.null()),
  handler: async (ctx, args) => {
    const plan = await ctx.db.query('billingAccountSubscriptions')
      .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    return plan ? toClose(plan) : null
  },
})

/** Whether a plan that just started or changed is one nobody can manage, such as a checkout paid after archiving. */
export const isAbandonedInternal = internalQuery({
  args: { billingAccountId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => await isAbandoned(ctx, args.billingAccountId),
})

/**
 * For an operator: live plans nobody can manage, including where every manager's account row is missing. Check those
 * people with the sign-in provider, then end each plan with `planClosingNode:closeAccountInternal`.
 */
export const listAbandonedInternal = internalQuery({
  args: {},
  returns: v.array(v.object({ billingAccountId: v.string(), planAmountCents: v.number(), certain: v.boolean() })),
  handler: async (ctx) => {
    const plans = (await Promise.all((['active', 'trialing', 'past_due'] as const).map((status) =>
      ctx.db.query('billingAccountSubscriptions').withIndex('by_status_updatedAt', (q) => q.eq('status', status)).collect()))).flat().filter(isLivePlan)
    const found = await Promise.all(plans.map(async ({ billingAccountId, planAmountCents }) =>
      await isAbandoned(ctx, billingAccountId, true)
        ? { billingAccountId, planAmountCents, certain: await isAbandoned(ctx, billingAccountId) } : null))
    return found.filter((row) => row !== null)
  },
})

/** Records a cancellation Stripe has confirmed, without waiting for its webhook. Safe to repeat. */
export const recordCanceledInternal = internalMutation({
  args: { billingAccountId: v.string(), stripeSubscriptionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const plan = await ctx.db.query('billingAccountSubscriptions')
      .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    // Stripe's "unpaid" is saved as canceled but still paid, and it has ended now too.
    if (!plan || plan.providerSubscriptionId !== args.stripeSubscriptionId
      || (plan.status === 'canceled' && plan.planKind === 'free')) return null
    const now = Date.now()
    await ctx.db.patch(plan._id, { planKind: 'free', planAmountCents: 0, status: 'canceled', autoTopUpEnabled: false, updatedAt: now })
    const balance = await ensureEmptyBalance(ctx, args.billingAccountId)
    await ctx.db.patch(balance._id, {
      ...(await canceledPlanCreditPatch(ctx, balance, balance.usedMicros, balance.reservedMicros)),
      updatedAt: now, version: balance.version + 1,
    })
    return null
  },
})
