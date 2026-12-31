import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'

/** Claude models that always decide for themselves how much to think, even when a call doesn't mention thinking. */
const CLAUDE_ALWAYS_THINKS = /(^|[/.])claude-(opus|sonnet|haiku|fable|mythos)-5(?![0-9])/i
/** Claude models that think only when a call sets a reasoning level. */
const CLAUDE_THINKS_WHEN_ASKED = /(^|[/.])claude-opus-4[.-][78](?![0-9])/i
const GEMINI_THINKS = /(^|\/)gemini-[34](?![0-9])/i

/**
 * Asks for readable thinking from models that otherwise think without showing any of it, so a reply that starts with
 * thinking doesn't look stuck. It never turns thinking on or changes how much a model thinks. Other models send
 * theirs unasked, and OpenAI's SDK asks for a summary whenever a reasoning level is set.
 */
export function withVisibleThinking(modelId: string, options: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  // `none` turns thinking off for this call.
  if (options.reasoning === 'none') return options
  const leveled = options.reasoning !== undefined && options.reasoning !== 'provider-default'
  if (CLAUDE_ALWAYS_THINKS.test(modelId) || (leveled && CLAUDE_THINKS_WHEN_ASKED.test(modelId))) {
    if (options.providerOptions?.anthropic?.thinking) return options
    return withProviderOption(options, 'anthropic', { thinking: { type: 'adaptive', display: 'summarized' } })
  }
  if (GEMINI_THINKS.test(modelId)) {
    const thinkingConfig = options.providerOptions?.google?.thinkingConfig
    return withProviderOption(options, 'google', {
      thinkingConfig: { includeThoughts: true, ...(thinkingConfig && typeof thinkingConfig === 'object' ? thinkingConfig : {}) },
    })
  }
  return options
}

function withProviderOption(
  options: LanguageModelV4CallOptions, provider: 'anthropic' | 'google', value: NonNullable<LanguageModelV4CallOptions['providerOptions']>[string],
): LanguageModelV4CallOptions {
  return {
    ...options,
    providerOptions: { ...options.providerOptions, [provider]: { ...options.providerOptions?.[provider], ...value } },
  }
}
