import { buildAssistantVisualSequence, type ToolVisualBlock } from '@overlay/chat-core'
import type { LocalThreadActivity, LocalThreadToolCall } from '@overlay/desktop-bridge'

/** Tool calls as the panel's rows show them. Providers can repeat a call id in another message, so keys include both. */
export function toolCallBlock(call: LocalThreadToolCall): ToolVisualBlock {
  return {
    kind: 'tool', key: `${call.messageId}:${call.toolCallId}`, name: call.name, state: call.state,
    toolInput: call.input as Record<string, unknown> | undefined, toolOutput: call.output,
  }
}

/**
 * Puts a fresh first page after the older calls already loaded. If more than a page is new, those older calls no
 * longer connect to it, so they go and `older` loads what comes between.
 */
export function mergeNewestCalls(
  loaded: Pick<LocalThreadActivity, 'calls' | 'older'>, newest: Pick<LocalThreadActivity, 'calls' | 'older'>,
): Pick<LocalThreadActivity, 'calls' | 'older'> {
  const first = newest.calls[0]
  const overlap = loaded.calls.findIndex(call => call.toolCallId === first?.toolCallId && call.messageId === first.messageId)
  return overlap < 0 ? newest : { calls: [...loaded.calls.slice(0, overlap), ...newest.calls], older: loaded.older }
}

/**
 * Adds the calls of the reply on screen that aren't saved yet: the step that is running. Its saved calls take the
 * page's newer state. Everything else comes from the computer, so only the last message is read here.
 */
export function withLiveCalls(
  saved: readonly ToolVisualBlock[], live: { id: string; parts?: unknown[] } | null | undefined,
): { calls: ToolVisualBlock[]; added: number } {
  const current = live ? buildAssistantVisualSequence(live.parts)
    .flatMap((block): ToolVisualBlock[] => block.kind === 'tool' ? [{ ...block, key: `${live.id}:${block.key}` }] : []) : []
  const byKey = new Map(current.map(block => [block.key, block]))
  const newestSaved = current.findIndex(block => block.key === saved.at(-1)?.key)
  const unsaved = current.slice(newestSaved + 1)
  return { calls: [...saved.map(block => byKey.get(block.key) ?? block), ...unsaved], added: unsaved.length }
}
