import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { suggestedModel, workKindOf } from '@/shared/ai/gateway/model-suggestions'
import type { ChatModel } from '@/shared/ai/gateway/model-types'
import { resolvePrivateModel, type ProviderModelList } from './private-model'
import type { PrivateModelProvider } from './private-threads'

type SwitchableAgent = { id: string; name: string; description?: string; instructions: string; modelId: string; canEdit?: boolean }

/** Overlay's catalog models that the keys on this computer can run. */
export function modelsForKeys(catalog: readonly ChatModel[], lists: readonly ProviderModelList[]): ChatModel[] {
  return catalog.filter((model) => !isByokModelId(model.id) && resolvePrivateModel(model.id, model.provider, lists) !== null)
}

/**
 * What runs work on Free that is set to a model Free can't run: the one the person chose for this computer, or the
 * best of their own. Null when nothing of theirs can, or the model is already one of theirs.
 */
export function ownModelInstead(modelId: string, models: readonly ChatModel[], chosenId: string | null): ChatModel | null {
  if (isByokModelId(modelId) || models.some(({ id }) => id === modelId)) return null
  return models.find(({ id }) => id === chosenId) ?? suggestedModel(models, 'general')
}

/**
 * Which agents switch to an AI the person just connected, and the model each gets. The agent they connected it for
 * always does. On Free, so does every other agent still on one of Overlay's models, which Free can't run.
 */
export function agentsToSwitch(
  agents: readonly SwitchableAgent[],
  models: readonly ChatModel[],
  { agentId, others }: { agentId?: string; others: boolean },
): { id: string; modelId: string }[] {
  return agents.flatMap((agent) => {
    if (agent.canEdit === false || !(agent.id === agentId || (others && !isByokModelId(agent.modelId)))) return []
    const model = suggestedModel(models, workKindOf(`${agent.name} ${agent.description ?? ''} ${agent.instructions}`))
    return model && model.id !== agent.modelId ? [{ id: agent.id, modelId: model.id }] : []
  })
}

/** The provider a pasted key belongs to, when its start says so. */
export function providerOfKey(key: string): PrivateModelProvider | null {
  const value = key.trim()
  if (value.startsWith('sk-ant-')) return 'anthropic'
  if (value.startsWith('sk-or-')) return 'openrouter'
  if (value.startsWith('AIza')) return 'google'
  return value.startsWith('sk-') ? 'openai' : null
}
