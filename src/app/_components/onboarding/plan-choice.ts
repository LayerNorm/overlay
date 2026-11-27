import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'

/** When the plan choice should show: the onboarding task finished, or the trial ran out with no plan. */
export function planChoiceReason(args: { taskStatus?: string; summary: WorkspaceBillingSummaryResponse | null | undefined; seen: { firstTask: boolean; paidFeature: boolean } }): 'first_task' | 'paid_feature' | null {
  const summary = args.summary
  if (!summary || (summary.subscription.planKind === 'paid' && summary.subscription.status !== 'canceled')) return null
  if (!args.seen.firstTask && (args.taskStatus === 'review' || args.taskStatus === 'done')) return 'first_task'
  const state = summary.executionAccess?.state
  if (!args.seen.paidFeature && summary.subscription.status !== 'trialing' && state === 'subscription_required') return 'paid_feature'
  if (!args.seen.paidFeature && summary.subscription.status === 'trialing' && state === 'budget_exhausted') return 'paid_feature'
  return null
}
