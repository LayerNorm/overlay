/**
 * Threads on this computer run and are stored only on the computer the desktop app is open on
 * (internal/develop/private-threads.md). Their ids never collide with Convex ids, so the agent page can tell them apart.
 */
export const PRIVATE_THREAD_PREFIX = 'private_'

export function isPrivateThreadId(id: string | null | undefined): id is string {
  return typeof id === 'string' && id.startsWith(PRIVATE_THREAD_PREFIX) && /^private_[a-z0-9]{8,64}$/.test(id)
}

const randomHex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('')

export function newPrivateThreadId(): string {
  return `${PRIVATE_THREAD_PREFIX}${randomHex()}`
}

/**
 * A chat or automation on this computer is a local thread with the Overlay agent that is listed on its own page, not
 * under an agent. Its id says which it is: an agent thread's id is hex, so it never starts with these words.
 */
const LOCAL_CHAT_PREFIX = `${PRIVATE_THREAD_PREFIX}chat`
const LOCAL_AUTOMATION_PREFIX = `${PRIVATE_THREAD_PREFIX}auto`

export const isLocalChatId = (id: string | null | undefined): id is string => isPrivateThreadId(id) && id.startsWith(LOCAL_CHAT_PREFIX)
export const isLocalAutomationThreadId = (id: string | null | undefined): id is string => isPrivateThreadId(id) && id.startsWith(LOCAL_AUTOMATION_PREFIX)
/** A thread on a computer that is listed under its agent. */
export const isLocalAgentThreadId = (id: string | null | undefined): id is string =>
  isPrivateThreadId(id) && !isLocalChatId(id) && !isLocalAutomationThreadId(id)

export const newLocalChatId = () => `${LOCAL_CHAT_PREFIX}${randomHex()}`
/** An automation has one thread on each computer it runs on. */
export const localAutomationThreadId = (automationId: string) => `${LOCAL_AUTOMATION_PREFIX}${automationId}`

export const PRIVATE_MODEL_PROVIDERS = ['anthropic', 'openai', 'google', 'openrouter'] as const
export type PrivateModelProvider = (typeof PRIVATE_MODEL_PROVIDERS)[number]
export const PRIVATE_PROVIDER_NAMES: Record<PrivateModelProvider, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  openrouter: 'OpenRouter',
}

/**
 * How a private turn calls its model: a key on this computer, or through Overlay's servers (`overlay`, paid
 * workspaces) to Overlay's models or the agent's provider connection.
 */
export type PrivateModelSource = PrivateModelProvider | 'overlay'
const PRIVATE_MODEL_SOURCES: readonly string[] = [...PRIVATE_MODEL_PROVIDERS, 'overlay']

/** `source/model` as stored with a private thread. */
export function parsePrivateModel(value: string | null | undefined): { provider: PrivateModelSource; modelId: string } | null {
  if (!value) return null
  const slash = value.indexOf('/')
  const provider = value.slice(0, slash) as PrivateModelSource
  const modelId = value.slice(slash + 1)
  return slash > 0 && modelId && PRIVATE_MODEL_SOURCES.includes(provider) ? { provider, modelId } : null
}
