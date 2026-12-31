import type { QueryCtx } from '../_generated/server'
import { accountPlanFor } from './accountSubscriptions'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The billing period caps and spend are counted in: the paid plan's current period, or (without one) 30-day periods
 * from the plan's last start, or from now. Always contains `now`.
 */
export async function currentBillingPeriod(ctx: Pick<QueryCtx, 'db'>, billingAccountId: string, now: number) {
  const plan = await accountPlanFor(ctx, { billingAccountId })
  if (plan?.currentPeriodStart !== undefined && plan.currentPeriodEnd !== undefined
    && plan.currentPeriodStart <= now && now < plan.currentPeriodEnd) {
    return { periodStart: plan.currentPeriodStart, periodEnd: plan.currentPeriodEnd }
  }
  let periodStart = plan?.currentPeriodStart !== undefined && plan.currentPeriodStart <= now ? plan.currentPeriodStart : now
  while (periodStart + 30 * DAY_MS <= now) periodStart += 30 * DAY_MS
  return { periodStart, periodEnd: periodStart + 30 * DAY_MS }
}
