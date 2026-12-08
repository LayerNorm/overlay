import type { UIMessage } from 'ai'
import type { DesktopBridge, LocalThreadMessagePiece, LocalThreadMessagePieces, LocalThreadShortened } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'

/**
 * A message too large for one page (internal/develop/private-threads.md), with the pieces loaded so far. It is only for
 * showing. It stays outside `useChat`, whose messages are never sent back, so a partial copy can't replace the saved one.
 */
export type ShortenedMessage = LocalThreadMessagePieces & { messageId: string; revision: number; bytes: number }

/** What a page says about its large messages, with the pieces it came with. */
export function shortenedMessage(info: LocalThreadShortened, message: UIMessage): ShortenedMessage {
  const parts = message.parts as unknown as LocalThreadMessagePiece['value'][]
  return { ...info, pieces: info.pieces.map((piece, index) => ({ ...piece, value: parts[index]! })) }
}

/**
 * Updates what is known from a page just read. What the reader already loaded stays, unless the message changed. One that
 * came whole this time isn't shortened any more.
 */
export function noteShortened(
  known: ReadonlyMap<string, ShortenedMessage>, messages: readonly UIMessage[], shortened: readonly LocalThreadShortened[] = [],
): ReadonlyMap<string, ShortenedMessage> {
  const now = new Map(shortened.map(info => [info.messageId, info]))
  const next = new Map(known)
  for (const message of messages) {
    const info = now.get(message.id)
    if (!info) next.delete(message.id)
    else if (known.get(message.id)?.revision !== info.revision) next.set(message.id, shortenedMessage(info, message))
  }
  return next
}

/** The loaded parts in order, with the slices of each text joined. */
export function shortenedParts(message: ShortenedMessage): UIMessage['parts'] {
  const parts: LocalThreadMessagePiece['value'][] = []
  let previous = -1
  for (const { part, slice, value } of message.pieces) {
    const last = parts.at(-1)
    if (slice !== undefined && part === previous && last) {
      parts[parts.length - 1] = { ...last, text: `${String(last.text)}${String(value.text)}` }
    } else {
      parts.push(value)
    }
    previous = part
  }
  return parts as unknown as UIMessage['parts']
}

/** How much isn't loaded, in bytes. */
export function notLoaded(message: ShortenedMessage): number {
  return Math.max(0, message.bytes - message.pieces.reduce((sum, piece) => sum + (piece.large ? 0 : piece.bytes), 0))
}

/**
 * Loads the next part of a message: the next run of pieces, or, once they're all here, the newest large part that is
 * still a placeholder, a slice at a time. Null when the message changed or is gone, so its page has to be read again.
 */
export async function loadMorePieces(
  { bridge, owner, threadId }: { bridge: DesktopBridge; owner: LocalThreadOwner; threadId: string },
  message: ShortenedMessage,
): Promise<ShortenedMessage | null> {
  const { messageId, revision, older, newer } = message
  const request = { owner, threadId, messageId, revision }
  if (older !== null || newer !== null) {
    const found = await bridge.call('localThreads.pieces', { ...request, from: older !== null ? { before: older } : { after: newer! } })
    if (!found) return null
    return older !== null
      ? { ...message, pieces: [...found.pieces, ...message.pieces], older: found.older }
      : { ...message, pieces: [...message.pieces, ...found.pieces], newer: found.newer }
  }
  const index = message.pieces.findLastIndex(piece => piece.large)
  const piece = message.pieces[index]
  if (!piece) return message
  let json = ''
  for (let from: number | null = 0; from !== null;) {
    const slice: { json: string; next: number | null } | null = await bridge.call('localThreads.part', { ...request, part: piece.part, from })
    if (!slice) return null
    json += slice.json
    from = slice.next
  }
  const { large: _large, ...whole } = piece
  void _large
  return { ...message, pieces: message.pieces.with(index, { ...whole, value: JSON.parse(json) as LocalThreadMessagePiece['value'] }) }
}
