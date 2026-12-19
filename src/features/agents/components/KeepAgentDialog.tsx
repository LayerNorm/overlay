'use client'

import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { NewAgentDialog } from './AgentConversationWorkspace.lazy'
import type { ComponentProps } from 'react'

/** A temporary agent kept as an agent: its name and brief, on the model of the agent that started it. */
export function KeepAgentDialog({ subagent, workspaceId, mode, modelId, onClose, onCreated }: {
  subagent: { id: string; name?: string; role?: string; brief?: string } | null
  workspaceId: string | null
  mode: ComponentProps<typeof NewAgentDialog>['mode']
  modelId?: string
  onClose(): void
  onCreated(agent: WorkspaceAgentDirectoryItem): Promise<void>
}) {
  if (!subagent) return null
  return (
    <NewAgentDialog
      key={subagent.id}
      open
      title="Keep as agent"
      workspaceId={workspaceId}
      mode={mode}
      initial={{
        name: subagent.name ?? '',
        instructions: [subagent.role, subagent.brief].filter(Boolean).join('\n\n'),
        ...(modelId ? { modelId } : {}),
      }}
      onClose={onClose}
      onCreated={async (agent) => { onClose(); await onCreated(agent) }}
    />
  )
}
