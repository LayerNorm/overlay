import type { Message } from '../services/chatTypes'

/** A turn being sent from here. Trying again adds `variantIndex`, shown as the message `replyId` until it is saved. */
export type SendingTurn = { turnId: string; replyId?: string; variantIndex?: number }

/**
 * The chat as loaded, with a turn being sent from here kept as it is shown until its reply has something to show. The
 * send can stay open for seconds after the reply starts, so waiting for it to end would hold back words already here.
 */
export function withSendingTurn(loaded: Message[], current: Message[], sending: SendingTurn | null): Message[] {
  if (!sending) return loaded
  const { turnId, replyId = turnId, variantIndex } = sending
  const isReply = (message: Message) => message.turnId === turnId && message.role === 'assistant' &&
    (variantIndex === undefined || message.variantIndex === variantIndex)
  // The reply shown while sending carries its own id; the saved one has the server's.
  const shown = current.find((message) => message.id === replyId && message.role === 'assistant')
  const live = loaded.some((message) => isReply(message) && hasReply(message))
  if (live && !(shown && hasReply(shown))) return loaded
  if (variantIndex !== undefined) return shown ? withReply(loaded.filter((message) => !isReply(message)), shown) : loaded
  const turn = current.filter((message) => message.turnId === turnId)
  return turn.length ? [...loaded.filter((message) => message.turnId !== turnId), ...turn] : loaded
}

/** Adds another reply after the ones its turn already has. */
export function withReply(messages: Message[], reply: Message): Message[] {
  const last = messages.findLastIndex((message) => message.turnId === reply.turnId)
  return last < 0 ? messages : [...messages.slice(0, last + 1), reply, ...messages.slice(last + 1)]
}

function hasReply(message: Message): boolean {
  return Boolean(message.content.trim() || message.blocks?.length ||
    message.responses?.some((response) => response.content.trim() || response.blocks?.length))
}
