'use client'

import type { ReactNode } from 'react'
import { ComposerNotice } from '@overlay/chat-react'
import { canManageWorkspace } from '@overlay/workspace-contracts'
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
type BillingWorkspace = { id: string; role: Parameters<typeof canManageWorkspace>[0] } | null | undefined

/**
 * What replaces the message box of a chat, an automation or an agent thread while the workspace's plan or balance
 * can't run it, so a message that would be refused is never sent. The balance is live, so the box comes back as soon
 * as that is fixed. The server makes the same check before it saves a message (`acceptAgentMessage`).
 */
export function useBillingBlock({ enabled, workspace, onThisComputer }: {
  enabled: boolean
  workspace: BillingWorkspace
  /** Works on this computer instead, which Free includes. Only in the desktop app. */
  onThisComputer?: () => void
}): ReactNode {
  const { capabilities } = useOverlayCapabilities()
  const active = Boolean(capabilities.billing && enabled)
  const entitlements = useLiveWorkspaceEntitlements<LiveEntitlements>(workspace?.id, active)
  if (!active || !entitlements || !workspace) return null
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
  const billing = manages ? { label: recovery.label, onSelect: () => openSettings(recovery.href) } : null
  const local = state === 'subscription_required' && onThisComputer
    ? { label: 'Use this computer', onSelect: onThisComputer } : null
  return (
    <ComposerNotice action={local ?? billing} secondary={local ? billing : null}>
      {EXECUTION_ACCESS_MESSAGES[state]}{manages || local ? '' : ' Ask a workspace owner or admin.'}
    </ComposerNotice>
  )
}

/** Only a thread with one agent: in rooms with people, messages between them need no plan. */
export function agentNeedsBilling(vm: { soloAgentParticipant: object | null; headerAgent: object | null }, guided: boolean): boolean {
  const agent = guided || !vm.soloAgentParticipant ? null : vm.headerAgent
  // An outside agent runs on its own machine, without a plan.
  return Boolean(agent && 'harness' in agent && agent.harness !== 'mcp')
}

/** The same for a thread with an agent, which can move to this computer. */
export function useThreadBillingBlock({ otherwise, vm, guided, workspace, threadWork, started, switching, makePrivate, moveToComputer }: {
  /** Another reason the agent can't work, which comes first. */
  otherwise?: ReactNode
  vm: Parameters<typeof agentNeedsBilling>[0]
  guided: boolean
  workspace: BillingWorkspace
  threadWork: { thisComputer: { available: boolean }; options?: { localComputer?: boolean } | null }
  /** Something was said in it, so it moves with its messages. */
  started: boolean
  switching: boolean
  makePrivate?: () => void
  moveToComputer?: () => void
}): ReactNode {
  const available = threadWork.thisComputer.available && threadWork.options?.localComputer && !switching
  const block = useBillingBlock({
    enabled: agentNeedsBilling(vm, guided), workspace,
    onThisComputer: available ? (started ? moveToComputer : makePrivate) : undefined,
  })
  return otherwise ?? block
}
