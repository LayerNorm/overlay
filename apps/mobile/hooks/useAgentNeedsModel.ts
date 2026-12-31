import { agentNeedsModel } from '../../../src/shared/agents/agent-needs-model'
import { isByokModelId } from '../../../src/shared/ai/gateway/byok-model-conversion'
import { isSoloWorkspace } from '../../../src/shared/workspaces/solo-workspace'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { api } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'

/**
 * Whether this agent waits for a model the workspace can use. False until that is known, and in a workspace with one
 * person in it, where their agents may use their own plans and keys.
 */
export function useAgentNeedsModel(agent: { modelId: string; visibility?: 'workspace' | 'creator' } | null | undefined): boolean {
  const ready = useNativeDataReady()
  const { activeWorkspace } = useWorkspace()
  const possible = Boolean(agent && activeWorkspace && !isSoloWorkspace(activeWorkspace) && agent.visibility !== 'creator' && isByokModelId(agent.modelId))
  const connections = useLiveResource(api.providers.browse.connections, ready && possible ? { workspaceId: activeWorkspace!.id } : null).data
  // Every workspace has a default connection, so none at all means they haven't arrived.
  return Boolean(possible && agent && connections?.length && agentNeedsModel(agent, connections))
}
