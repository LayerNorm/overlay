import type { AssistantVisualSegment, ToolGroupItem } from '@overlay/chat-core'

/**
 * A reply's pieces while it is being written. A run of tool calls normally holds the thinking between them; here each
 * stretch of thinking is its own piece, so it can show as it happens and then fold away.
 */
export function liveSegments(segments: readonly AssistantVisualSegment[]): AssistantVisualSegment[] {
  return segments.flatMap((segment): AssistantVisualSegment[] => {
    if (segment.kind !== 'tools') return [segment]
    const pieces: AssistantVisualSegment[] = []
    let calls: ToolGroupItem[] | null = null
    segment.items.forEach((item, index) => {
      const originIndex = segment.originIndex + index
      if (item.kind === 'reasoning') {
        pieces.push({ kind: 'reasoning', block: item, originIndex })
        calls = null
      } else if (calls) calls.push(item)
      else pieces.push({ kind: 'tools', items: calls = [item], originIndex })
    })
    return pieces
  })
}

/** Where the agent's current thinking is, or -1 when it is doing something else. */
export function thinkingIndex(segments: readonly AssistantVisualSegment[]): number {
  const last = segments.at(-1)
  return last?.kind === 'reasoning' && last.block.text.trim() ? segments.length - 1 : -1
}
