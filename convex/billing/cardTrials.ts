import { v } from 'convex/values'
import { WORKSPACE_TRIAL_CREDIT_CENTS, isWorkspaceTrial } from '@/shared/billing/execution-access'
import { internalMutation, internalQuery, query, type QueryCtx } from '../_generated/server'
import { requireServerSecret } from '../lib/auth'
import { ensureEmptyBalance } from './accountModel'
import { trialRefusal } from './lib/trialRefusal'
import { isUnpaidTrial, unpaidTrialFor } from './lib/unpaidTrial'

/**
 * Whether checkout may offer this person a free trial here: their first, in a workspace that has never had a plan.
 * The card is only known after checkout, so `claimInternal` checks everything again before adding the credit.
 */
export async function trialAvailableFor(ctx: Pick<QueryCtx, 'db'>, args: { workspaceId: string; userId: string }): Promise<boolean> {
  const person = await ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', args.userId)).first()
  if (!person || person.workspaceTrialStartedAt !== undefined) return false
  const account = await ctx.db.query('billingAccounts').withIndex('by_workspaceId', (q) => q.eq('workspaceId', args.workspaceId)).unique()
  if (!account) return true
  const plan = await ctx.db.query('billingAccountSubscriptions')
    .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', account.billingAccountId)).unique()
  // Opening checkout saves a row with only a Stripe customer, so the row alone doesn't mean there was a plan.
  return !plan || (plan.planKind === 'free' && !plan.providerSubscriptionId && !plan.paidInvoiceId && !plan.trialSubscriptionId)
}

export const availableByServer = query({
  args: { workspaceId: v.string(), userId: v.string(), serverSecret: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    return await trialAvailableFor(ctx, args)
  },
})

/** This backend owns the account (a shared Stripe test account reaches every preview) and may still need to act. */
export const needsClaimInternal = internalQuery({
  args: { billingAccountId: v.string(), stripeSubscriptionId: v.string() },
  returns: v.object({ owned: v.boolean(), started: v.boolean(), refused: v.optional(trialRefusal) }),
  handler: async (ctx, args) => {
    const account = await ctx.db.query('billingAccounts')
      .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    if (account?.scope !== 'workspace') return { owned: false, started: false }
    const plan = await ctx.db.query('billingAccountSubscriptions')
      .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    return {
      owned: true, started: plan?.trialSubscriptionId === args.stripeSubscriptionId,
      ...(plan?.providerSubscriptionId === args.stripeSubscriptionId && plan.trialRefused ? { refused: plan.trialRefused } : {}),
    }
  },
})

/** The trial to cancel before its person is deleted or its workspace archived. */
export const unpaidInternal = internalQuery({
  args: { userId: v.optional(v.string()), workspaceId: v.optional(v.string()) },
  returns: v.union(v.object({ billingAccountId: v.string(), stripeSubscriptionId: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const plan = await unpaidTrialFor(ctx, args)
    return plan ? { billingAccountId: plan.billingAccountId, stripeSubscriptionId: plan.providerSubscriptionId! } : null
  },
})

/** Records a cancellation Stripe has confirmed, without waiting for its webhook. */
export const recordCanceledInternal = internalMutation({
  args: { billingAccountId: v.string(), stripeSubscriptionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const plan = await ctx.db.query('billingAccountSubscriptions')
      .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    if (plan && plan.providerSubscriptionId === args.stripeSubscriptionId && isUnpaidTrial(plan)) {
      await ctx.db.patch(plan._id, { planKind: 'free', planAmountCents: 0, status: 'canceled', autoTopUpEnabled: false, updatedAt: Date.now() })
    }
    return null
  },
})

/**
 * Starts a trial once its card is known, in one transaction: one per card, person and workspace. Otherwise it records
 * why, and the caller cancels the Stripe subscription, which hasn't charged anything. Safe to repeat.
 */
export const claimInternal = internalMutation({
  args: {
    billingAccountId: v.string(),
    stripeSubscriptionId: v.string(),
    userId: v.string(),
    /** The card Stripe will charge; null when that isn't a card it can identify. */
    card: v.union(v.object({ hash: v.string(), prepaid: v.boolean() }), v.null()),
  },
  returns: v.object({
    outcome: v.union(v.literal('started'), v.literal('refused'), v.literal('duplicate'), v.literal('closed'), v.literal('ended')),
    reason: v.optional(trialRefusal),
  }),
  handler: async (ctx, args) => {
    const plan = await ctx.db.query('billingAccountSubscriptions')
      .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    if (!plan || plan.providerSubscriptionId !== args.stripeSubscriptionId) {
      // The workspace already follows another subscription, so this one would charge every month and never be used.
      if (plan?.providerSubscriptionId && plan.status !== 'canceled') return { outcome: 'duplicate' as const }
      throw new Error('trial_subscription_not_saved')
    }
    if (plan.trialSubscriptionId === args.stripeSubscriptionId) return { outcome: 'started' as const }
    if (!isWorkspaceTrial(plan)) {
      // Anything but a recorded refusal (paid or ended meanwhile) must never be canceled here.
      return plan.status === 'canceled' && plan.trialRefused
        ? { outcome: 'refused' as const, reason: plan.trialRefused } : { outcome: 'ended' as const }
    }
    // A checkout left open can finish after its workspace is archived, where nobody could cancel the trial.
    const account = await ctx.db.query('billingAccounts').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', args.billingAccountId)).unique()
    const workspace = account?.workspaceId
      ? await ctx.db.query('workspaces').withIndex('by_workspaceId', (q) => q.eq('workspaceId', account.workspaceId!)).unique() : null
    if (account?.status !== 'active' || workspace?.status !== 'active') return { outcome: 'closed' as const }
    const { card } = args
    const [person, cardUsed] = await Promise.all([
      ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', args.userId)).first(),
      card ? ctx.db.query('billingTrialCards').withIndex('by_cardHash', (q) => q.eq('cardHash', card.hash)).first() : null,
    ])
    const reason = !card ? 'not_card' as const : cardUsed ? 'card_used' as const
      : !person || person.workspaceTrialStartedAt !== undefined || plan.trialSubscriptionId ? 'person_used' as const
        : card.prepaid ? 'prepaid_card' as const : null
    const now = Date.now()
    if (reason || !card) {
      await ctx.db.patch(plan._id, { trialRefused: reason ?? 'not_card', planKind: 'free', planAmountCents: 0, status: 'canceled', autoTopUpEnabled: false, updatedAt: now })
      return { outcome: 'refused' as const, reason: reason ?? 'not_card' as const }
    }
    const grantMicros = WORKSPACE_TRIAL_CREDIT_CENTS * 10_000
    const balance = await ensureEmptyBalance(ctx, args.billingAccountId)
    await ctx.db.insert('billingTrialCards', { cardHash: card.hash, createdAt: now })
    await ctx.db.patch(person!._id, { workspaceTrialStartedAt: now, workspaceTrialBillingAccountId: args.billingAccountId })
    await ctx.db.patch(plan._id, { trialSubscriptionId: args.stripeSubscriptionId, trialGrantMicros: grantMicros, trialRefused: undefined, updatedAt: now })
    await ctx.db.patch(balance._id, {
      institutionalGrantMicros: balance.institutionalGrantMicros + grantMicros, mode: 'budgeted',
      version: balance.version + 1, updatedAt: now,
    })
    return { outcome: 'started' as const }
  },
})
