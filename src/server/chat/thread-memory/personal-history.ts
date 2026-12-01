import type { UIMessage } from '@/server/ai/sdk'
import { clipToTokens, estimateTextTokens, type ThreadHistoryRow } from '@/shared/chat/thread-memory'
import { shortenedMarker, type HistoryConverter } from './fill-history'

/**
 * Attached files cost more than their link. Images are usually well under this. The size of another kind of file in
 * tokens is unknown, so it is counted high.
 */
const IMAGE_TOKENS = 2_000
const FILE_TOKENS = 10_000
const MESSAGE_TOKENS = 8

function uiMessageTokens(message: UIMessage): number {
  return message.parts.reduce((total, part) => total + (
    part.type === 'text' ? estimateTextTokens(part.text)
      : part.type === 'file' ? (part.mediaType.startsWith('image/') ? IMAGE_TOKENS : FILE_TOKENS)
        : 0
  ), MESSAGE_TOKENS)
}

export function personalHistoryConverter(skip: {
  /** This turn's own rows: its message is added separately, and its reply is still empty. */
  skipTurnId?: string
  skipMessageId?: string
}): HistoryConverter<UIMessage> {
  const message = (row: ThreadHistoryRow, text: string, files: ThreadHistoryRow['files']): UIMessage | null => {
    if ((skip.skipTurnId && row.turnId === skip.skipTurnId) || row.id === skip.skipMessageId) return null
    const parts: UIMessage['parts'] = [
      ...(text.trim() ? [{ type: 'text' as const, text }] : []),
      ...(files ?? []).map(file => ({ type: 'file' as const, ...file })),
    ]
    return parts.length > 0 ? { id: row.id, role: row.role, parts } : null
  }
  return {
    convert: row => message(row, row.content, row.files),
    tokens: uiMessageTokens,
    withText: (row, text) => message(row, text, undefined),
  }
}

/** The message being answered. It is always sent with its files. Only its text is shortened, when it alone is too long. */
export function fitLatestMessage(
  latest: UIMessage,
  savedMessageId: string | undefined,
  budgetTokens: number,
): { message: UIMessage; tokens: number } {
  const tokens = uiMessageTokens(latest)
  // Leaves a little room for what came before it.
  const limit = Math.floor(budgetTokens * 0.9)
  if (tokens <= limit) return { message: latest, tokens }
  const rest = latest.parts.filter(part => part.type !== 'text')
  const text = latest.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n\n')
  const marker = savedMessageId ? shortenedMarker(savedMessageId, true) : shortenedMarker('', false)
  const room = Math.max(limit - uiMessageTokens({ ...latest, parts: rest }), estimateTextTokens(marker) + 1)
  const message: UIMessage = {
    ...latest,
    parts: [...(text ? [{ type: 'text' as const, text: clipToTokens(text, room, marker) }] : []), ...rest],
  }
  return { message, tokens: uiMessageTokens(message) }
}
