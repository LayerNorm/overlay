import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'

/**
 * The OpenAI SDK builds every subscription request, and it drops the reasoning settings of any model whose name it
 * doesn't know. That is every model outside Codex, so this says the model reasons and asks for readable thinking.
 *
 * Only for models the bridge's catalog lists levels for: for any other Claude model it turns a level into a fixed
 * thinking budget, which current ones reject. `none` is sent only when listed, because the rest can't turn thinking off.
 */
export function subscriptionReasoningOptions(
  providerId: string, reasoningLevels: readonly string[] | undefined, reasoning: LanguageModelV4CallOptions['reasoning'],
) {
  if (providerId === 'codex' || !reasoningLevels?.length) return {}
  if (reasoning === 'none' && !reasoningLevels.includes('none')) return {}
  return { forceReasoning: true, reasoningSummary: 'detailed', systemMessageMode: 'system' } as const
}

/**
 * Providers with open models stream their thinking as `reasoning_text`, which the OpenAI SDK ignores. This renames it
 * to the summary event the SDK reads. When a provider sends both for one item, the kind that came first is kept, so
 * the same thinking never shows twice.
 */
export function readableThinkingEvents() {
  const kinds = new Map<string, 'summary' | 'raw'>()
  return (event: Record<string, unknown>): Record<string, unknown> | null => {
    const kind = event.type === 'response.reasoning_summary_text.delta' ? 'summary'
      : event.type === 'response.reasoning_text.delta' ? 'raw' : null
    if (!kind) return event
    const itemId = String(event.item_id)
    if (!kinds.has(itemId)) kinds.set(itemId, kind)
    if (kinds.get(itemId) !== kind) return null
    return kind === 'summary' ? event : { ...event, type: 'response.reasoning_summary_text.delta', summary_index: 0 }
  }
}
