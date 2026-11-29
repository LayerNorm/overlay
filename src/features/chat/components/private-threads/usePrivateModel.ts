'use client'

import { useEffect, useMemo, useState } from 'react'
import type { DesktopBridge, LocalModelKeys } from '@overlay/desktop-bridge'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useLiveWorkspaceBilling } from '@/hooks/use-billing'
import { getModel } from '@/shared/ai/gateway/model-data'
import { privateModelIdentity, resolvePrivateModel, type ProviderModelList } from '@/shared/agents/private-model'
import { PRIVATE_MODEL_PROVIDERS, PRIVATE_PROVIDER_NAMES, type PrivateModelProvider } from '@/shared/agents/private-threads'

const cache = new Map<PrivateModelProvider, Promise<{ id: string; name: string }[]>>()

/**
 * Where the agent's own model runs (src/shared/agents/private-model.ts): its provider connection, a key on this
 * computer, or Overlay's models. `resolved` is null when none can run it.
 */
export function usePrivateModel(
  bridge: DesktopBridge,
  keys: LocalModelKeys | null,
  agentModelId: string,
  workspaceId: string,
) {
  const [lists, setLists] = useState<ProviderModelList[] | null>(null)
  const billing = useLiveWorkspaceBilling(workspaceId)
  const relay = useDesktopBridge()?.info.capabilities.includes('modelRelay') ?? false
  const sources = useMemo(() => keys ? PRIVATE_MODEL_PROVIDERS.filter((provider) => keys[provider]) : null, [keys])
  useEffect(() => {
    if (!sources) return
    let live = true
    void Promise.all(sources.map(async (provider) => {
      let models = cache.get(provider)
      if (!models) {
        models = bridge.call('localThreads.models', { provider }).then((result) => result.models)
        cache.set(provider, models)
        models.catch(() => cache.delete(provider))
      }
      return { provider, models: await models.catch(() => []) }
    })).then((result) => { if (live) setLists(result) })
    return () => { live = false }
  }, [bridge, sources])

  const catalog = getModel(agentModelId)
  const { connection, name, provider } = privateModelIdentity(agentModelId, catalog?.provider)
  const paid = billing?.executionAccess?.canExecute
  // The catalog also holds the person's own connections, which Overlay's models can't run.
  const hosted = Boolean(catalog) && !connection
  const overlay = { connections: Boolean(relay && paid), models: Boolean(relay && paid && hosted) }
  const direct = provider && provider in PRIVATE_PROVIDER_NAMES && provider !== 'openrouter'
    ? PRIVATE_PROVIDER_NAMES[provider as PrivateModelProvider] : null
  const loading = !sources || (sources.length > 0 && lists === null) || billing === undefined
  return {
    loading,
    // Nothing is chosen until billing is known, so a connection's thread never starts on a key by accident.
    resolved: loading ? null : resolvePrivateModel(agentModelId, catalog?.provider, lists ?? [], overlay),
    modelName: catalog?.name ?? (name || agentModelId),
    /** What could run this model, for the notice: a key, or (unpaid workspaces) upgrading. */
    notice: [
      `To run it on this computer, add ${direct ? `${article(direct)} ${direct} or OpenRouter` : 'an OpenRouter'} key.`,
      relay && paid === false && connection ? 'A paid workspace can use your connected provider.' : '',
      relay && paid === false && hosted ? 'A paid workspace can also use Overlay’s models.' : '',
    ].filter(Boolean).join(' '),
  }
}

const article = (word: string) => /^[AEIOU]/i.test(word) ? 'an' : 'a'
