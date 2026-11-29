import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { isWorkspaceTrial } from '@/shared/billing/execution-access'

export type PlanChoiceReason = 'first_task' | 'credit_used'
export type PlanChoiceSeen = { firstTask: boolean; creditUsed: boolean }

/** When the plan choice shows: once when a trial's first task is done, and once when its credit is spent. */
export function planChoiceReason(args: {
  /** The agent finished its turn on the first task, or the person moved the task on. */
  taskFinished: boolean
  summary: WorkspaceBillingSummaryResponse | null | undefined
  seen: PlanChoiceSeen
}): PlanChoiceReason | null {
  const { summary, seen, taskFinished } = args
  if (!summary || !isWorkspaceTrial(summary.subscription)) return null
  if (summary.executionAccess?.state === 'subscription_required') return seen.creditUsed ? null : 'credit_used'
  return !seen.firstTask && taskFinished ? 'first_task' : null
}
