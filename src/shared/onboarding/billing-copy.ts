import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { isWorkspaceTrial } from '@/shared/billing/execution-access'

export function onboardingTaskMessage(summary: Pick<WorkspaceBillingSummaryResponse, 'canManage' | 'executionAccess'>, workspaceName: string): string {
  if (summary.executionAccess?.canExecute) return `Saved. ${workspaceName}'s budget covers this, so you can start now.`
  if (!summary.canManage && summary.executionAccess?.state === 'subscription_required') return `Saved as a draft. ${workspaceName} needs an active plan before tasks can run, and only owners and admins can set that up.`
  return "I've saved your first task. We'll check your workspace budget before we start."
}

/** Flow 4's reply to the first task. Only says it's free when this workspace's trial will pay for it. */
export function onboardingFirstTaskMessage(
  summary: Pick<WorkspaceBillingSummaryResponse, 'canManage' | 'executionAccess' | 'subscription'>,
  workspaceName: string,
): string {
  if (summary.canManage && summary.executionAccess?.state === 'subscription_required') return "I've saved your first task. I can start once this workspace has a plan."
  if (!summary.executionAccess?.canExecute) return onboardingTaskMessage(summary, workspaceName)
  return isWorkspaceTrial(summary.subscription)
    ? "Got it. The first dollar of usage is on us, no card needed."
    : `Got it. ${workspaceName}'s budget covers this.`
}
