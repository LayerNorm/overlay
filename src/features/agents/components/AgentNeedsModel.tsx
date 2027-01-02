'use client'

import type { ReactNode } from 'react'
import { ComposerNotice } from '@overlay/chat-react'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { useAgentNeedsModel } from '@/hooks/use-agent-needs-model'
import { openAgentModelChoice } from '../lib/agent-model-choice'

/** What to show in place of the message box while the agent waits for a model, or nothing. */
export function useAgentNeedsModelNotice(agent: WorkspaceAgentDirectoryItem | null): ReactNode {
  const needsModel = useAgentNeedsModel(agent)
  return needsModel && agent ? <AgentNeedsModelNotice agent={agent} /> : null
}

/** In place of the message box while the agent waits for a model. Someone who can't change the agent only reads why. */
function AgentNeedsModelNotice({ agent }: { agent: { id: string; name: string; canEdit?: boolean } }) {
  return (
    <ComposerNotice action={agent.canEdit === false ? null : { label: 'Choose a model', onSelect: () => openAgentModelChoice(agent.id) }}>
      {agent.name} needs a model before it can work.
    </ComposerNotice>
  )
}
