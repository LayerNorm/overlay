import { isByokModelId, parseByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import type { PrivateModelProvider, PrivateModelSource } from './private-threads'

/**
 * A private thread runs the agent's own model (internal/develop/private-threads.md). Where it runs depends on the model:
 *
 * - A provider connection ("byok/<connection>/claude-opus-5-5", a subscription or API key from Settings → Providers)
 *   runs through Overlay's servers, like the agent's cloud turns: in a paid workspace, or on Free in a workspace with
 *   only this person (the provider bills it; Overlay never charges a Free workspace). It never falls back to a key on
 *   this computer or to Overlay's metered models. Where connections can't be used at all (a Free workspace with other
 *   people, or an older app), a key on this computer that has the same model runs it.
 * - Any other model runs from the provider's key on this computer, then an OpenRouter key, then Overlay's metered
 *   models when the workspace pays for them. Free never uses Overlay's metered models.
 *
 * Ids differ between Overlay's catalog and providers ("anthropic/claude-sonnet-4.5" is "claude-sonnet-4-5-20250929" at
 * Anthropic), so key matching ignores the catalog prefix, treats "." and "-" alike and accepts dated releases.
 */
export type ProviderModelList = { provider: PrivateModelProvider; models: { id: string; name: string }[] }
export type ResolvedPrivateModel = { provider: PrivateModelSource; modelId: string }

const DIRECT = ['anthropic', 'openai', 'google'] as const satisfies readonly PrivateModelProvider[]
const normalize = (id: string) => id.toLowerCase().replace(/\./g, '-')

function pick(models: { id: string }[], wanted: string): string | null {
  const target = normalize(wanted)
  const exact = models.find((model) => normalize(model.id) === target)
  if (exact) return exact.id
  // Dated releases ("claude-sonnet-4-5-20250929", "gpt-5-2025-08-07"); the newest sorts last by id.
  const dated = models
    .filter((model) => new RegExp(`^${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{4}-?\\d{2}-?\\d{2}$`).test(normalize(model.id)))
    .map((model) => model.id)
    .sort()
  return dated.at(-1) ?? null
}

/** The model behind an agent's model id, without the catalog or connection prefix, and who makes it when known. */
export function privateModelIdentity(agentModelId: string, catalogProvider: string | undefined) {
  const connection = isByokModelId(agentModelId)
  const id = connection ? parseByokModelId(agentModelId)?.rawModelId ?? '' : agentModelId
  const slash = id.indexOf('/')
  const prefix = slash > 0 ? id.slice(0, slash) : undefined
  return {
    connection,
    name: slash > 0 ? id.slice(slash + 1) : id,
    // A connection may be named anything ("Work proxy"), so a maker in the model id itself comes first.
    provider: connection ? prefix ?? catalogProvider : catalogProvider ?? prefix,
    /** Only the id can say who makes it: any provider that lists exactly this id has the model. */
    anyProvider: connection && !prefix,
  }
}

export function resolvePrivateModel(
  agentModelId: string,
  catalogProvider: string | undefined,
  lists: readonly ProviderModelList[],
  /** What can run through Overlay's servers: connections, and (for a model in Overlay's catalog) Overlay's models. */
  overlay: { connections: boolean; models: boolean } = { connections: false, models: false },
): ResolvedPrivateModel | null {
  const { connection, name, provider, anyProvider } = privateModelIdentity(agentModelId, catalogProvider)
  if (!name) return null
  if (connection && overlay.connections) return { provider: 'overlay', modelId: agentModelId }
  for (const direct of DIRECT) {
    if (!anyProvider && direct !== provider) continue
    const list = lists.find((entry) => entry.provider === direct)
    const id = list ? pick(list.models, name) : null
    if (id) return { provider: direct, modelId: id }
  }
  const openrouter = lists.find((entry) => entry.provider === 'openrouter')
  if (openrouter && provider) {
    const id = pick(openrouter.models, `${provider}/${name}`)
    if (id) return { provider: 'openrouter', modelId: id }
  }
  return overlay.models && !connection ? { provider: 'overlay', modelId: agentModelId } : null
}
