const WORKSPACE_BILLING = '/app/settings?section=workspace&workspace_tab=billing'

/**
 * The billing action under an agent reply that could not start for a billing reason
 * (`agentStartFailureReason` codes). It opens Settings › Workspace › Billing; `upgrade=1` also opens
 * Choose a plan when the workspace has none, and a paid workspace lands on its credits and top-ups.
 */
export function billingRecoveryAction(code: string | undefined): { label: string; href: string } | null {
  switch (code) {
    case 'budget_exhausted': return { label: 'Upgrade or add credits', href: `${WORKSPACE_BILLING}&upgrade=1` }
    case 'subscription_required': return { label: 'Choose a plan', href: `${WORKSPACE_BILLING}&upgrade=1` }
    case 'payment_pending':
    case 'billing_suspended': return { label: 'Open billing', href: WORKSPACE_BILLING }
    default: return null
  }
}
