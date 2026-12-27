import { parseByokModelId, isByokModelId, type ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'

/**
 * Whether a workspace agent is still set to a model on someone's own plan or key, as it is right after moving from
 * Personal. The workspace can't use that connection, so the agent waits for a model the workspace has. Teammates don't
 * see the connection at all, which means the same thing. `connections` is what the viewer can see in this workspace.
 */
export function agentNeedsModel(
  agent: { modelId: string; visibility?: 'workspace' | 'creator' },
  connections: readonly Pick<ByokConnectionRow, '_id' | 'scope'>[],
): boolean {
  if ((agent.visibility ?? 'workspace') !== 'workspace' || !isByokModelId(agent.modelId)) return false
  const connectionId = parseByokModelId(agent.modelId)?.connectionId
  return connections.find((connection) => connection._id === connectionId)?.scope !== 'workspace'
}

type OfferedModel = { id: string; name: string; connectionScope?: 'personal' | 'workspace' }

const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * The models to offer first in place of `modelName`: the same model from somewhere the workspace has, then the
 * workspace's own providers, then Overlay's recommendations.
 */
export function replacementModels<T extends OfferedModel>(models: readonly T[], modelName: string | null, recommendedIds: readonly string[], limit = 4): T[] {
  const same = modelName ? models.filter((model) => nameKey(model.name) === nameKey(modelName)) : []
  const own = models.filter((model) => model.connectionScope === 'workspace')
  const recommended = recommendedIds.flatMap((id) => models.find((model) => model.id === id) ?? [])
  return [...new Set([...same, ...own.slice(0, 2), ...recommended, ...own])].slice(0, limit)
}
