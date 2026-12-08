import test from 'node:test'
import assert from 'node:assert/strict'
import { billingRecoveryAction } from './billing-recovery'

test('billing start failures point at Workspace Billing; other failures add nothing', () => {
  assert.deepEqual(billingRecoveryAction('budget_exhausted'), {
    label: 'Upgrade or add credits',
    href: '/app/settings?section=workspace&workspace_tab=billing&upgrade=1',
  })
  assert.equal(billingRecoveryAction('subscription_required')?.label, 'Choose a plan')
  assert.equal(billingRecoveryAction('billing_suspended')?.href, '/app/settings?section=workspace&workspace_tab=billing')
  assert.equal(billingRecoveryAction('payment_pending')?.label, 'Open billing')
  for (const code of ['host_offline', 'start_failed', 'harness_failed', undefined]) assert.equal(billingRecoveryAction(code), null)
})
