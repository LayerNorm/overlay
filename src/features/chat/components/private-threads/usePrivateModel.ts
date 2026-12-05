'use client'

import { useEffect, useMemo, useState } from 'react'
import type { DesktopBridge, LocalModelKeys } from '@overlay/desktop-bridge'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useLiveWorkspaceBilling } from '@/hooks/use-billing'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { isSoloWorkspace } from '@/shared/workspaces/solo-workspace'
import { getModel } from '@/shared/ai/gateway/model-data'
import { privateModelIdentity, resolvePrivateModel, type ProviderModelList } from '@/shared/agents/private-model'
import { PRIVATE_MODEL_PROVIDERS, PRIVATE_PROVIDER_NAMES, type PrivateModelProvider } from '@/shared/agents/private-threads'

const cache = new Map<PrivateModelProvider, Promise<{ id: string; name: string }[]>>()

type KeyProblem = 'rejected' | 'unreachable'

/** The models each key on this computer can use, and why a key's models couldn't be listed. */
function useKeyModels(bridge: DesktopBridge, keys: LocalModelKeys | null) {
  const [result, setResult] = useState<{ lists: ProviderModelList[]; problems: Partial<Record<PrivateModelProvider, KeyProblem>> } | null>(null)
  const sources = useMemo(() => keys ? PRIVATE_MODEL_PROVIDERS.filter((provider) => keys[provider]) : null, [keys])
  useEffect(() => {
    if (!sources) return
    let live = true
    void Promise.all(sources.map(async (provider) => {
      let models = cache.get(provider)
      if (!models) {
        models = bridge.call('localThreads.models', { provider }).then((response) => response.models)
        cache.set(provider, models)
        models.catch(() => cache.delete(provider))
      }
      return await models.then(
        (found) => ({ provider, models: found, problem: undefined }),
        // The Agent Host's message for a 401 or 403 from the provider.
        (error: unknown) => ({ provider, models: [], problem: /did not accept this key/i.test(String(error)) ? 'rejected' as const : 'unreachable' as const }),
      )
    })).then((listed) => {
      if (!live) return
      setResult({
        lists: listed.map(({ provider, models }) => ({ provider, models })),
        problems: Object.fromEntries(listed.flatMap(({ provider, problem }) => problem ? [[provider, problem]] : [])),
      })
    })
    return () => { live = false }
  }, [bridge, sources])
  return result
}

const article = (word: string) => /^[AEIOU]/i.test(word) ? 'an' : 'a'

/**
 * A key that may have this model (its maker's or OpenRouter's) but couldn't be checked. One we couldn't reach comes
 * first, because it may still work.
 */
function keyProblem(provider: string | undefined, problems: Partial<Record<PrivateModelProvider, KeyProblem>>) {
  const found = PRIVATE_MODEL_PROVIDERS.flatMap((key) => {
    const problem = key === provider || key === 'openrouter' ? problems[key] : undefined
    return problem ? [{ key, problem }] : []
  })
  return found.find(({ problem }) => problem === 'unreachable') ?? found[0] ?? null
}

function keyProblemNotice({ key, problem }: NonNullable<ReturnType<typeof keyProblem>>): string {
  const name = PRIVATE_PROVIDER_NAMES[key]
  return problem === 'rejected'
    ? `${name} didn’t accept your key. Replace it in Settings → Desktop, then open this thread again.`
    : `Couldn’t check your ${name} key. Check your connection, then open this thread again.`
}

/** What could run this model: a key, or (workspaces without a plan) upgrading. */
function missingModelNotice(provider: string | undefined, upgrade: 'connection' | 'hosted' | null): string {
  const direct = provider && provider in PRIVATE_PROVIDER_NAMES && provider !== 'openrouter'
    ? PRIVATE_PROVIDER_NAMES[provider as PrivateModelProvider] : null
  const addKey = `To run it on this computer, add ${direct ? `${article(direct)} ${direct} or OpenRouter` : 'an OpenRouter'} key.`
  if (!upgrade) return addKey
  return `${addKey} ${upgrade === 'connection'
    ? 'A paid plan can use your connected provider here.' : 'A paid plan can also use Overlay’s models.'}`
}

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
  const keyModels = useKeyModels(bridge, keys)
  const billing = useLiveWorkspaceBilling(workspaceId)
  const relay = useDesktopBridge()?.info.capabilities.includes('modelRelay') ?? false
  const catalog = getModel(agentModelId)
  const { connection, name, provider } = privateModelIdentity(agentModelId, catalog?.provider)
  // The catalog also holds the person's own connections, which Overlay's models can't run.
  const hosted = Boolean(catalog) && !connection
  // Only a workspace without a plan counts as unpaid (Free). One that is paid but low on budget, or has a billing
  // problem, still goes through Overlay's servers, which say what to do: it never moves to a key here instead.
  const unpaid = billing?.executionAccess?.state === 'subscription_required'
  // Free is the person's own models: with only this person in the workspace, their provider connection still runs
  // through Overlay's servers (never charged). Overlay's hosted models need a paid plan. A Free workspace with other
  // people can't use the relay at all.
  const workspace = useOptionalWorkspace()?.activeWorkspace
  const solo = workspace?.id === workspaceId && isSoloWorkspace(workspace)
  const connections = relay && (!unpaid || solo)
  const models = relay && !unpaid && hosted
  // Nothing is chosen until billing is known, so a connection's thread never starts on a key by accident.
  const chosen = keyModels && billing !== undefined
    ? resolvePrivateModel(agentModelId, catalog?.provider, keyModels.lists, { connections, models })
    : null
  // A key we couldn't reach may have this model, so don't spend the workspace's budget instead. A rejected key can't
  // run anything, so it doesn't stand in the way.
  const problem = keyProblem(provider, keyModels?.problems ?? {})
  const blocked = chosen?.provider === 'overlay' && hosted && problem?.problem === 'unreachable'
  const resolved = blocked ? null : chosen
  const upgrade = connection ? 'connection' : hosted ? 'hosted' : null
  return {
    loading: !keyModels || billing === undefined,
    resolved,
    modelName: catalog?.name ?? (name || agentModelId),
    notice: problem && !resolved ? keyProblemNotice(problem) : missingModelNotice(provider, relay && unpaid ? upgrade : null),
  }
}
