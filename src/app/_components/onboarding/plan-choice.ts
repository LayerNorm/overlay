import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { isWorkspaceTrial } from '@/shared/billing/execution-access'

export type PlanChoiceReason = 'first_task' | 'trial_ended'
export type PlanChoiceSeen = { firstTask: boolean; trialEnded: boolean }

/** When the plan choice shows: once when a trial's first task is done, and once when the trial's time or credit ends. */
export function planChoiceReason(args: {
  taskStatus?: string
  summary: WorkspaceBillingSummaryResponse | null | undefined
  seen: PlanChoiceSeen
  /** The trial's last day passed while the page was open; time alone doesn't refresh the live summary. */
  expired?: boolean
}): PlanChoiceReason | null {
  const { summary, seen, taskStatus } = args
  if (!summary || !isWorkspaceTrial(summary.subscription)) return null
  const ended = args.expired || summary.executionAccess?.state === 'subscription_required'
  if (ended) return seen.trialEnded ? null : 'trial_ended'
  return !seen.firstTask && (taskStatus === 'review' || taskStatus === 'done') ? 'first_task' : null
}
