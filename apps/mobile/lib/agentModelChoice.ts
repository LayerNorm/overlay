import type { ChatModel } from '@overlay/app-core'

/** The model a new agent starts on: the one Overlay recommends, else a free one, else the best there is. */
export function defaultAgentModelId(models: readonly ChatModel[], preferred?: string): string {
  if (preferred && models.some((model) => model.id === preferred)) return preferred
  const best = [...models].sort((a, b) => b.intelligence - a.intelligence)
  return best.find((model) => model.cost === 0)?.id ?? best[0]?.id ?? ''
}
