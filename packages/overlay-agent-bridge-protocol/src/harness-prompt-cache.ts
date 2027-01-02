import type { LanguageModelV4CallOptions, LanguageModelV4Prompt, LanguageModelV4ToolResultOutput } from '@ai-sdk/provider'

// Prompt caching for harness model calls. Providers reuse the longest unchanged
// prompt prefix (tools, then system, then messages), so the harness keeps that
// prefix byte-stable between steps: the system prompt holds only fixed
// instructions and the per-step working state rides in one trailing message.
// Measured in scripts/experiments/prompt-caching.mts.

const STATE_FLAG = 'harnessWorkingState'
const NOTE_FLAG = 'harnessNote'

type ProviderOptions = Record<string, Record<string, unknown>>
type PromptEntry = { role: string; content: unknown; providerOptions?: ProviderOptions }

/**
 * The trailing per-step working-state message. Replaced, never accumulated.
 * Text-part content keeps it valid as both a ModelMessage and a provider prompt message.
 */
export function harnessStateMessage(text: string): {
  role: 'user'; content: Array<{ type: 'text'; text: string }>; providerOptions: { overlay: { [STATE_FLAG]: true } }
} {
  return { role: 'user', content: [{ type: 'text', text }], providerOptions: { overlay: { [STATE_FLAG]: true } } }
}

export function isHarnessStateMessage(message: { role: string; providerOptions?: unknown }): boolean {
  const overlay = (message.providerOptions as ProviderOptions | undefined)?.overlay
  return message.role === 'user' && overlay?.[STATE_FLAG] === true
}

/** Something the harness tells the model as a `user` message, marked so it is never taken for the person's words. */
export function harnessNote(text: string): {
  role: 'user'; content: Array<{ type: 'text'; text: string }>; providerOptions: { overlay: { [NOTE_FLAG]: true } }
} {
  return { role: 'user', content: [{ type: 'text', text }], providerOptions: { overlay: { [NOTE_FLAG]: true } } }
}

/** Whether a message is the person's own, rather than the harness's state or one of its notes. */
export function isPersonMessage(message: { role?: unknown; providerOptions?: unknown }): boolean {
  const overlay = (message.providerOptions as ProviderOptions | undefined)?.overlay
  return message.role === 'user' && overlay?.[STATE_FLAG] !== true && overlay?.[NOTE_FLAG] !== true
}

/** AI SDK carries prepareStep messages forward; drop earlier state messages before reuse or persistence. */
export function withoutHarnessStateMessages<T extends { role: string; providerOptions?: unknown }>(messages: T[]): T[] {
  return messages.some(isHarnessStateMessage) ? messages.filter(message => !isHarnessStateMessage(message)) : messages
}

// Anthropic caches nothing unless blocks carry cacheControl, so mark tools, system and conversation.
// Providers with implicit caching (OpenAI, Gemini, DeepSeek, Kimi) only need the stable prefix.
export function usesExplicitPromptCache(modelId: string): boolean {
  return /(^|\/)(anthropic\/|claude)/i.test(modelId.replace(/^byok\/[^/]+\//, ''))
}

const CACHE_POINT = { cacheControl: { type: 'ephemeral' } }
const OPENAI_CACHE_POINT = { mode: 'explicit' } as const

function markOpenAIBreakpoint<T extends { providerOptions?: LanguageModelV4CallOptions['providerOptions'] }>(part: T): T {
  return {
    ...part,
    providerOptions: {
      ...part.providerOptions,
      openai: { ...part.providerOptions?.openai, promptCacheBreakpoint: OPENAI_CACHE_POINT },
    },
  }
}

function asOpenAIToolContent(output: LanguageModelV4ToolResultOutput) {
  if (output.type === 'content') return output
  const text = output.type === 'execution-denied' ? output.reason ?? 'Tool call execution denied.'
    : output.type === 'json' || output.type === 'error-json' ? JSON.stringify(output.value)
    : output.value
  // Keep the wire shape stable as an older result loses its explicit breakpoint.
  return { ...output, type: 'content' as const, value: [{ type: 'text' as const, text }] }
}

function lastMatchingIndex<T>(items: readonly T[], matches: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index--) {
    if (matches(items[index]!)) return index
  }
  return -1
}

function withOpenAIExplicitCache(options: LanguageModelV4CallOptions, prompt: LanguageModelV4Prompt, stateIndex: number) {
  const firstSystem = prompt.findIndex(entry => entry.role === 'system')
  const firstUser = prompt.findIndex((entry, index) => entry.role === 'user' && index !== stateIndex)
  const toolTurnEnds = new Set(prompt.flatMap((entry, index) => (
    entry.role === 'tool' && prompt[index + 1]?.role !== 'tool' ? [index] : []
  )).slice(-2))
  return {
    ...options,
    providerOptions: {
      ...options.providerOptions,
      openai: { ...options.providerOptions?.openai, promptCacheOptions: OPENAI_CACHE_POINT },
    },
    prompt: prompt.map((entry, index): LanguageModelV4Prompt[number] => {
      if (entry.role === 'system' && index === firstSystem) return markOpenAIBreakpoint(entry)
      if (entry.role === 'user' && index === firstUser) {
        return { ...entry, content: entry.content.map((part, position) =>
          part.type === 'text' && position === entry.content.length - 1 ? markOpenAIBreakpoint(part) : part) }
      }
      if (entry.role !== 'tool') return entry
      const lastResult = toolTurnEnds.has(index) ? lastMatchingIndex(entry.content, part => part.type === 'tool-result') : -1
      return { ...entry, content: entry.content.map((part, position) => {
        if (part.type !== 'tool-result') return part
        const output = asOpenAIToolContent(part.output)
        const value = position === lastResult ? output.value.map((item, itemIndex) => (
          item.type === 'text' && itemIndex === output.value.length - 1 ? markOpenAIBreakpoint(item) : item
        )) : output.value
        return { ...part, output: { ...output, value } }
      }) }
    }),
  }
}

function withoutCachePoint(options: ProviderOptions | undefined): ProviderOptions | undefined {
  if (!options) return options
  const next = { ...options }
  for (const key of ['anthropic', 'openrouter'] as const) {
    if (!next[key] || !('cacheControl' in next[key])) continue
    const rest = { ...next[key] }
    delete rest.cacheControl
    if (Object.keys(rest).length) next[key] = rest
    else delete next[key]
  }
  return next
}

function withCachePoint(options: ProviderOptions | undefined): ProviderOptions {
  return { ...options, anthropic: { ...options?.anthropic, ...CACHE_POINT }, openrouter: { ...options?.openrouter, ...CACHE_POINT } }
}

function withoutOverlayFlag(options: ProviderOptions | undefined): ProviderOptions | undefined {
  if (!options?.overlay) return options
  const next = { ...options }
  delete next.overlay
  return Object.keys(next).length ? next : undefined
}

function compactPlanToolResults(prompt: LanguageModelV4Prompt): LanguageModelV4Prompt {
  return prompt.map(entry => entry.role !== 'tool' ? entry : {
    ...entry,
    content: entry.content.map(part => {
      if (part.type !== 'tool-result' || part.output.type !== 'json') return part
      const result = part.output.value
      if (!result || typeof result !== 'object' || Array.isArray(result) || result.success === false) return part
      const { planRevision, plan, step, applied } = result
      const revision = typeof planRevision === 'number' ? { planRevision } : {}
      if (part.toolName === 'harness_set_plan' && Array.isArray(plan)) {
        return { ...part, output: { type: 'json', value: { ...revision, stepCount: plan.length } } }
      }
      if (part.toolName === 'harness_update_step' && step && typeof step === 'object' && !Array.isArray(step)
        && typeof step.id === 'string' && typeof step.status === 'string') {
        return { ...part, output: { type: 'json', value: { ...revision, step: { id: step.id, status: step.status } } } }
      }
      if (part.toolName === 'harness_update_step' && Array.isArray(plan) && Array.isArray(applied)) {
        return { ...part, output: { type: 'json', value: { success: true, applied } } }
      }
      return part
    }),
  })
}

/**
 * Applied at model dispatch in both runtimes. Uses at most three
 * of Anthropic's four breakpoints: last tool, system prompt, last conversation message.
 */
export function applyHarnessPromptCache(
  modelId: string, options: LanguageModelV4CallOptions, openAIExplicitCache = false,
): LanguageModelV4CallOptions {
  const stateIndex = lastMatchingIndex(options.prompt as PromptEntry[], isHarnessStateMessage)
  // Keep full results in history. The trailing state is the authoritative plan for this request.
  const sourcePrompt = stateIndex >= 0 && stateIndex === options.prompt.length - 1
    ? compactPlanToolResults(options.prompt) : options.prompt
  const prompt = (sourcePrompt as PromptEntry[]).map(entry => {
    const providerOptions = withoutOverlayFlag(withoutCachePoint(entry.providerOptions))
    const next = { ...entry }
    if (providerOptions) next.providerOptions = providerOptions
    else delete next.providerOptions
    return next
  })
  if (openAIExplicitCache && modelId === 'openai/gpt-6.2-sol' && stateIndex >= 0 && stateIndex === prompt.length - 1
    && options.providerOptions?.gateway?.zeroDataRetention !== true
    && !options.providerOptions?.openai?.promptCacheOptions && !options.providerOptions?.openai?.promptCacheRetention
    && !options.tools?.some(tool => tool.type === 'provider')) {
    return withOpenAIExplicitCache(options, prompt as LanguageModelV4Prompt, stateIndex)
  }
  if (!usesExplicitPromptCache(modelId)) {
    return { ...options, prompt: prompt as LanguageModelV4CallOptions['prompt'] }
  }
  const lastSystem = lastMatchingIndex(prompt, entry => entry.role === 'system')
  if (lastSystem >= 0) prompt[lastSystem] = { ...prompt[lastSystem]!, providerOptions: withCachePoint(prompt[lastSystem]!.providerOptions) }
  const conversationEnd = (stateIndex >= 0 ? stateIndex : prompt.length) - 1
  if (conversationEnd > lastSystem) {
    prompt[conversationEnd] = { ...prompt[conversationEnd]!, providerOptions: withCachePoint(prompt[conversationEnd]!.providerOptions) }
  }
  const tools = options.tools?.map((tool, index, all) => {
    if (tool.type !== 'function') return tool
    const providerOptions = withoutCachePoint(tool.providerOptions as ProviderOptions | undefined)
    return index === all.length - 1
      ? { ...tool, providerOptions: withCachePoint(providerOptions) }
      : { ...tool, ...(providerOptions ? { providerOptions } : {}) }
  })
  return { ...options, prompt: prompt as LanguageModelV4CallOptions['prompt'],
    ...(tools ? { tools: tools as LanguageModelV4CallOptions['tools'] } : {}) }
}
