import type { WorkspaceExecutionState } from '@/shared/billing/execution-access'

const REFUSALS: ReadonlySet<string> = new Set<WorkspaceExecutionState>([
  'subscription_required', 'payment_pending', 'budget_exhausted', 'billing_suspended',
])

/** Why the workspace's plan or balance refused a message. It was not saved, so its text belongs back in the message box. */
export function billingRefusalCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error) || !('status' in error) || error.status !== 402) return null
  return typeof error.code === 'string' && REFUSALS.has(error.code) ? error.code : null
}
