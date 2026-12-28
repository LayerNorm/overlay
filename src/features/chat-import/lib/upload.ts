import type { ImportedChat, ImportedMessage } from '@overlay/desktop-bridge/imported-chats'

/**
 * Chats are sent a few at a time, and a long one in several pieces: a call holds at most this much, well under what one
 * Convex mutation can take or write.
 */
export const MAX_PIECES_PER_CALL = 50
export const MAX_MESSAGES_PER_CALL = 400
export const MAX_CHARACTERS_PER_CALL = 1_000_000

export type ChatPiece = Omit<ImportedChat, 'messages'> & { folder?: string; messageCount: number; from: number; messages: ImportedMessage[] }

const lettersIn = (message: ImportedMessage) =>
  [message.text, ...message.actions ?? [], ...message.files ?? []].reduce((sum, text) => sum + text.length, 0)

/** One chat's messages in order, cut where a call would get too big. */
export function chatPieces(chat: ImportedChat & { folder?: string }, start = 0): ChatPiece[] {
  const { messages, ...rest } = chat
  const pieces: ChatPiece[] = []
  let from = start
  do {
    let end = from
    for (let size = 0; end < messages.length && end - from < MAX_MESSAGES_PER_CALL; end++) {
      size += lettersIn(messages[end]!)
      if (size > MAX_CHARACTERS_PER_CALL && end > from) break
    }
    pieces.push({ ...rest, messageCount: messages.length, from, messages: messages.slice(from, end) })
    from = end
  } while (from < messages.length)
  return pieces
}

/** Gathers pieces and sends them, in order, each time a call is full. */
export function pieceSender(send: (pieces: ChatPiece[]) => Promise<void>) {
  let waiting: ChatPiece[] = [], messages = 0, letters = 0
  const flush = async () => {
    if (!waiting.length) return
    const pieces = waiting
    waiting = []; messages = 0; letters = 0
    await send(pieces)
  }
  return {
    async add(chat: ImportedChat) {
      for (const piece of chatPieces(chat)) {
        const size = piece.messages.reduce((sum, message) => sum + lettersIn(message), 0)
        if (waiting.length >= MAX_PIECES_PER_CALL || messages + piece.messages.length > MAX_MESSAGES_PER_CALL
          || letters + size > MAX_CHARACTERS_PER_CALL) await flush()
        waiting.push(piece)
        messages += piece.messages.length
        letters += size
      }
    },
    flush,
  }
}
