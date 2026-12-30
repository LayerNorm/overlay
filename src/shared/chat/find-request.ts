import { oneShotRequest } from '@/shared/app/one-shot-request'

/** Opens a thread's find bar on words found elsewhere, such as in global search. */
export type FindRequest = {
  conversationId: string
  query: string
  /** The match to start at: a message, or a turn in a personal chat. */
  id?: string
  /** The link that opened the thread already goes to that message. */
  linked?: boolean
}

export const findRequest = oneShotRequest<FindRequest>((request, conversationId) => request.conversationId === conversationId)
