'use client'

import type { ReactNode } from 'react'
import { Button } from '@overlay/ui/primitives'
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
    <div role="status" className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 rounded-[22px] border border-(--border) bg-(--surface-elevated) py-2 pr-2.5 pl-5 text-sm text-(--muted)">
      <span className="min-w-0 flex-1 basis-48">{agent.name} needs a model before it can work.</span>
      {agent.canEdit === false ? null : (
        <Button type="button" variant="primary" size="sm" className="rounded-full" onClick={() => openAgentModelChoice(agent.id)}>Choose a model</Button>
      )}
    </div>
  )
}
