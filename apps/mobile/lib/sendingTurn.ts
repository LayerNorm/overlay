import type { Message } from '../services/chatTypes'

/**
 * The chat as loaded, with a turn being sent from here kept as it is shown until its reply has something to show. The
 * send can stay open for seconds after the reply starts, so waiting for it to end would hold back words already here.
 */
export function withSendingTurn(loaded: Message[], current: Message[], turnId: string | null): Message[] {
  if (!turnId) return loaded
  // The reply shown while sending carries the turn's own id; the saved one has the server's.
  const shown = current.find((message) => message.id === turnId && message.role === 'assistant')
  const live = loaded.some((message) => message.turnId === turnId && message.role === 'assistant' && hasReply(message))
  if (live && !(shown && hasReply(shown))) return loaded
  const sending = current.filter((message) => message.turnId === turnId)
  return sending.length ? [...loaded.filter((message) => message.turnId !== turnId), ...sending] : loaded
}

function hasReply(message: Message): boolean {
  return Boolean(message.content.trim() || message.blocks?.length ||
    message.responses?.some((response) => response.content.trim() || response.blocks?.length))
}
