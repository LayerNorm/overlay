import type { ReactionChip } from '../components/chat/bubbles'

type ReactionRowRecord = ReactionChip & { messageId: string }

/** Reactions by message, in the order they were first used. */
export function reactionsByMessage(rows: readonly ReactionRowRecord[] | undefined): Record<string, ReactionChip[]> {
  const map: Record<string, ReactionChip[]> = {}
  for (const { messageId, emoji, count, reactedByCurrentPrincipal } of rows ?? []) {
    (map[messageId] ??= []).push({ emoji, count, reactedByCurrentPrincipal })
  }
  return map
}
