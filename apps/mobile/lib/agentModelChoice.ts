import type { ChatModel } from '@overlay/app-core'
import { sortChatModels } from './chatModels'

export type AgentModelChoice = { label: 'Auto' | 'Fast' | 'Most capable'; detail: string; modelId: string }

/** The model a new agent starts on: the one Overlay recommends, else a free one, else the best there is. */
export function defaultAgentModelId(models: readonly ChatModel[], preferred?: string): string {
  if (preferred && models.some((model) => model.id === preferred)) return preferred
  const best = [...models].sort((a, b) => b.intelligence - a.intelligence)
  return best.find((model) => model.cost === 0)?.id ?? best[0]?.id ?? ''
}

/** Three plain choices, so nobody has to know model names. Each says which model it stands for. */
export function agentModelChoices(models: readonly ChatModel[], preferred?: string): AgentModelChoice[] {
  const auto = models.find((model) => model.id === defaultAgentModelId(models, preferred))
  if (!auto) return []
  const others = models.filter((model) => model.id !== auto.id)
  const best = sortChatModels(others)[0]
  const fast = others
    .filter((model) => model.id !== best?.id && model.speedTier === 3)
    .sort((a, b) => a.cost - b.cost || b.intelligence - a.intelligence)[0]
  return [
    { label: 'Auto', detail: `Best for most people. ${auto.name}`, modelId: auto.id },
    ...(fast ? [{ label: 'Fast' as const, detail: `Quick answers. ${fast.name}`, modelId: fast.id }] : []),
    ...(best && best.intelligence > auto.intelligence
      ? [{ label: 'Most capable' as const, detail: `For harder work, uses more. ${best.name}`, modelId: best.id }]
      : []),
  ]
}
