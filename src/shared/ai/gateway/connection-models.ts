import type { AppSettings } from '@overlay/app-core'
import { byokModelId, type ByokConnectionRow } from './byok-model-conversion'
import { DEFAULT_CURATED_CHAT_MODEL_IDS } from './model-data'
import { DEFAULT_MODEL_ID } from './model-types'

type ModelSettings = Pick<AppSettings, 'enabledChatModelIds' | 'modelOrder' | 'defaultActModelId' | 'defaultAskModelIds'>

/** The models shown in lists. An empty saved list means the standard ones. */
export function getEffectiveSettingsModelIds(enabledModelIds: readonly string[]): string[] {
  return enabledModelIds.length > 0 ? [...enabledModelIds] : [...DEFAULT_CURATED_CHAT_MODEL_IDS]
}

/** What to save when one model is turned on or off. The order is left alone until the person has set one. */
export function settingsAfterModelToggle(settings: { enabledChatModelIds: readonly string[]; modelOrder: readonly string[] }, modelId: string, on: boolean): Partial<ModelSettings> {
  const without = (ids: readonly string[]) => ids.filter((id) => id !== modelId)
  const change = (ids: readonly string[]) => on ? (ids.includes(modelId) ? [...ids] : [...ids, modelId]) : without(ids)
  return {
    enabledChatModelIds: change(getEffectiveSettingsModelIds(settings.enabledChatModelIds)),
    ...(settings.modelOrder.length > 0 ? { modelOrder: change(settings.modelOrder) } : {}),
  }
}

/** What to save after a connection is gone, so nothing still points at its models. */
export function settingsAfterDisconnect(settings: ModelSettings, connection: Pick<ByokConnectionRow, '_id' | 'providerId' | 'enabledModelIds'>): Partial<ModelSettings> {
  const subscription = connection.providerId.startsWith('subscription:')
  const removed = new Set(connection.enabledModelIds.map((id) => byokModelId(connection._id, id)))
  const enabled = getEffectiveSettingsModelIds(settings.enabledChatModelIds).filter((id) => !removed.has(id))
  const ask = settings.defaultAskModelIds.filter((id) => !removed.has(id))
  return {
    enabledChatModelIds: enabled.length > 0 ? enabled : [...DEFAULT_CURATED_CHAT_MODEL_IDS],
    modelOrder: settings.modelOrder.filter((id) => !removed.has(id)),
    ...(!subscription && removed.has(settings.defaultActModelId ?? '') ? { defaultActModelId: DEFAULT_MODEL_ID } : {}),
    ...(!subscription && ask.length !== settings.defaultAskModelIds.length ? { defaultAskModelIds: ask.length > 0 ? ask : [DEFAULT_MODEL_ID] } : {}),
  }
}
