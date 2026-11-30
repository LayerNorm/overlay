import type { Doc } from '../../_generated/dataModel'
import type { QueryCtx } from '../../_generated/server'
import { isWorkspaceTrial } from '../../../src/shared/billing/execution-access'

/**
 * A trial that could still charge its card for the first time: running, waiting for the first payment, or after that
 * payment failed (Stripe keeps retrying). A plan with a confirmed payment isn't one.
 */
export function isUnpaidTrial(plan: Doc<'billingAccountSubscriptions'> | null | undefined): boolean {
  return Boolean(plan?.providerSubscriptionId) && plan!.planKind === 'paid' && plan!.status !== 'canceled'
    && plan!.paidPeriodStart === undefined
    && (isWorkspaceTrial(plan) || plan!.trialSubscriptionId === plan!.providerSubscriptionId)
}

/** The unpaid trial this person started, or this workspace's. */
export async function unpaidTrialFor(ctx: Pick<QueryCtx, 'db'>, args: { userId?: string; workspaceId?: string }) {
  const billingAccountId = args.userId
    ? (await ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', args.userId!)).first())?.workspaceTrialBillingAccountId
    : args.workspaceId
      ? (await ctx.db.query('billingAccounts').withIndex('by_workspaceId', (q) => q.eq('workspaceId', args.workspaceId)).unique())?.billingAccountId
      : undefined
  if (!billingAccountId) return null
  const plan = await ctx.db.query('billingAccountSubscriptions')
    .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', billingAccountId)).unique()
  return isUnpaidTrial(plan) ? plan : null
}
