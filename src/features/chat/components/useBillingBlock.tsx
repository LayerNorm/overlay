'use client'

import type { ReactNode } from 'react'
import { canManageWorkspace } from '@overlay/workspace-contracts'
import { Button } from '@overlay/ui/primitives'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useLiveWorkspaceEntitlements } from '@/hooks/use-billing'
import { openSettings } from '@/shared/app/settings-location'
import {
  EXECUTION_ACCESS_MESSAGES,
  workspaceExecutionAccess,
  type ExecutionSubscription,
} from '@/shared/billing/execution-access'
import { billingRecoveryAction } from './collaboration/billing-recovery'

type LiveEntitlements = ExecutionSubscription & { budgetRemainingCents: number; budgetTotalCents: number }

/**
 * What replaces the message box of an agent thread while the workspace's plan or balance can't run its agent, so a
 * message that would be refused is never sent. The balance is live, so the box comes back as soon as that is fixed.
 * The server makes the same check before it saves a message (`acceptAgentMessage`).
 */
export function useBillingBlock({ vm, guided, workspace, otherwise }: {
  vm: { soloAgentParticipant: object | null; headerAgent: object | null }
  /** Guided setup has its own message box. */
  guided: boolean
  workspace: { id: string; role: Parameters<typeof canManageWorkspace>[0] } | null | undefined
  /** What already replaces the message box for another reason, which comes first. */
  otherwise: ReactNode
}): ReactNode {
  const { capabilities } = useOverlayCapabilities()
  // Only a thread with one agent: in rooms with people, messages between them need no plan.
  const agent = guided || !vm.soloAgentParticipant ? null : vm.headerAgent
  // An outside agent runs on its own machine, without a plan.
  const enabled = Boolean(capabilities.billing && agent && 'harness' in agent && agent.harness !== 'mcp')
  const entitlements = useLiveWorkspaceEntitlements<LiveEntitlements>(workspace?.id, enabled)
  if (otherwise || !enabled || !entitlements || !workspace) return otherwise ?? null
  const { state } = workspaceExecutionAccess({
    billingEnabled: true,
    accountStatus: 'active',
    subscription: entitlements,
    remainingCents: entitlements.budgetRemainingCents,
    totalCents: entitlements.budgetTotalCents,
  })
  const recovery = billingRecoveryAction(state)
  if (!recovery) return null
  const manages = canManageWorkspace(workspace.role)
  return (
    <div role="status" className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 rounded-[22px] border border-(--border) bg-(--surface-elevated) py-2 pr-2.5 pl-5 text-sm text-(--muted)">
      <span className="min-w-0 flex-1 basis-48">
        {EXECUTION_ACCESS_MESSAGES[state]}{manages ? '' : ' Ask a workspace owner or admin.'}
      </span>
      {manages ? (
        <Button type="button" variant="primary" size="sm" className="rounded-full" onClick={() => openSettings(recovery.href)}>{recovery.label}</Button>
      ) : null}
    </div>
  )
}
