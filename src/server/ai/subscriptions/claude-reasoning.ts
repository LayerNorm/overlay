import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'

/**
 * The OpenAI SDK builds every subscription request, and it drops the reasoning settings of any model whose name it
 * doesn't know. For Claude that lost the chosen reasoning level and left its thinking unreadable, so this says the
 * model reasons and asks for a readable summary.
 *
 * Only for models the bridge's catalog lists levels for: it turns a level for any other model into a fixed thinking
 * budget, which current Claude models reject. `none` is left out too, because most of them can't turn thinking off.
 */
export function claudeReasoningOptions(
  providerId: string, reasoningLevels: readonly string[] | undefined, reasoning: LanguageModelV4CallOptions['reasoning'],
) {
  if (providerId !== 'claude' || !reasoningLevels?.length || reasoning === 'none') return {}
  return { forceReasoning: true, reasoningSummary: 'detailed', systemMessageMode: 'system' } as const
}
