'use client'

import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { useByokModels } from '@/components/providers/useByokModels'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { agentNeedsModel } from '@/shared/agents/agent-needs-model'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { isSoloWorkspace } from '@/shared/workspaces/solo-workspace'

/**
 * Whether this agent waits for a model the workspace can use. False until that is known, and in a workspace with one
 * person in it, where their agents may use their own plans and keys.
 */
export function useAgentNeedsModel(agent: Pick<WorkspaceAgentDirectoryItem, 'modelId' | 'visibility'> | null): boolean {
  const workspace = useOptionalWorkspace()?.activeWorkspace
  const possible = Boolean(agent && workspace && !isSoloWorkspace(workspace) && agent.visibility !== 'creator' && isByokModelId(agent.modelId))
  const { connections, isLoading, error } = useByokModels({ enabled: possible })
  // Every workspace has a default connection, so none at all means they haven't arrived.
  return Boolean(possible && agent && !isLoading && !error && connections.length > 0 && agentNeedsModel(agent, connections))
}
