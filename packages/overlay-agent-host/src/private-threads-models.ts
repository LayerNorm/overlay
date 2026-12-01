import { FALLBACK_CONTEXT_WINDOW } from '@layernorm/overlay-agent-bridge-protocol'
import type { PrivateModelProvider, PrivateTurnModel } from './private-threads-protocol.js'

export type PrivateModelInfo = { id: string; name: string }

/**
 * Lists the chat models a key can use, straight from the provider. Used to check
 * a key when the person adds it and to fill the model picker; nothing is cached.
 */
export async function listProviderModels(
  provider: PrivateModelProvider,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PrivateModelInfo[]> {
  const get = async (url: string, headers: Record<string, string>) => {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) })
    if (response.status === 401 || response.status === 403) throw new Error('The provider did not accept this key.')
    if (!response.ok) throw new Error(`The provider answered ${response.status}.`)
    return await response.json() as Record<string, unknown>
  }
  switch (provider) {
    case 'anthropic': {
      const body = await get('https://api.anthropic.com/v1/models?limit=1000', { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' })
      return rows(body.data).map(row => ({ id: String(row.id), name: String(row.display_name ?? row.id) }))
    }
    case 'openai': {
      const body = await get('https://api.openai.com/v1/models', { authorization: `Bearer ${apiKey}` })
      return rows(body.data)
        .map(row => String(row.id))
        .filter(id => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|search|instruct|embedding)/.test(id))
        .sort((a, b) => b.localeCompare(a))
        .map(id => ({ id, name: id }))
    }
    case 'google': {
      const body = await get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { 'x-goog-api-key': apiKey })
      return rows(body.models)
        .filter(row => Array.isArray(row.supportedGenerationMethods) && row.supportedGenerationMethods.includes('generateContent'))
        .filter(row => /gemini/.test(String(row.name)) && !/(embedding|tts|image|audio|live)/.test(String(row.name)))
        .map(row => ({ id: String(row.name).replace(/^models\//, ''), name: String(row.displayName ?? row.name) }))
    }
    case 'openrouter': {
      await get('https://openrouter.ai/api/v1/key', { authorization: `Bearer ${apiKey}` })
      const body = await get('https://openrouter.ai/api/v1/models?supported_parameters=tools', { authorization: `Bearer ${apiKey}` })
      return rows(body.data).map(row => ({ id: String(row.id), name: String(row.name ?? row.id) }))
    }
  }
}

const CONTEXT_WINDOW_TIMEOUT_MS = 5_000
/** Windows the providers reported, while the host runs. Models rarely change theirs. */
const contextWindows = new Map<string, number>()

/**
 * The model's context window, from whoever runs it: Overlay's catalog (sent with the turn) or the provider's own model
 * list. When neither says, as with OpenAI's API and provider connections, or the list can't be reached in time, it's
 * the cloud's safe default, which only means older messages are summarized sooner.
 */
export async function modelContextWindow(model: PrivateTurnModel, fetchImpl: typeof fetch = fetch): Promise<number> {
  if (model.provider === 'overlay') return model.contextWindow ?? FALLBACK_CONTEXT_WINDOW
  const key = `${model.provider}/${model.modelId}`
  const known = contextWindows.get(key)
  if (known) return known
  const reported = await reportedContextWindow(model, fetchImpl).catch((_error) => undefined)
  if (typeof reported !== 'number' || !Number.isSafeInteger(reported) || reported <= 0) return FALLBACK_CONTEXT_WINDOW
  contextWindows.set(key, reported)
  return reported
}

async function reportedContextWindow(
  { provider, modelId, apiKey }: Exclude<PrivateTurnModel, { provider: 'overlay' }>,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const get = async (url: string, headers: Record<string, string>) => {
    const response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(CONTEXT_WINDOW_TIMEOUT_MS) })
    return response.ok ? await response.json() as Record<string, unknown> : {}
  }
  switch (provider) {
    case 'anthropic':
      return (await get(`https://api.anthropic.com/v1/models/${encodeURIComponent(modelId)}`, { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' })).max_input_tokens
    case 'google':
      return (await get(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}`, { 'x-goog-api-key': apiKey })).inputTokenLimit
    case 'openrouter': {
      const body = await get('https://openrouter.ai/api/v1/models', { authorization: `Bearer ${apiKey}` })
      const model = rows(body.data).find(row => row.id === modelId)
      const provided = (model?.top_provider as { context_length?: unknown } | undefined)?.context_length
      // The provider OpenRouter uses first can allow less than the model does.
      return typeof provided === 'number' ? Math.min(provided, Number(model?.context_length)) : model?.context_length
    }
    case 'openai':
      return undefined
  }
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object')) : []
}
