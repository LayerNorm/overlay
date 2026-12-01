import 'server-only'

import { getOverlayServerContext } from '@/server/bootstrap'
import type { MessagePageRange, MessagePosition } from '@/shared/chat/message-position'
import type { SharedConversation } from '@/shared/chat/shared-conversation'
import { AI_THREAD_PAGE_MESSAGES } from '@/shared/chat/transcript-limits'

/** Which page of a shared chat a link opens. With neither, it opens at the first message. */
export type SharedPageQuery = { after?: string | string[]; before?: string | string[] }

const positionParam = (position: MessagePosition) => `${position.createdAt}_${position.insertedAt}`

function parsePosition(value: string | string[] | undefined): MessagePosition | null {
  if (typeof value !== 'string' || !/^\d{1,16}(\.\d{1,16})?_\d{1,16}(\.\d{1,16})?$/.test(value)) return null
  const [createdAt, insertedAt] = value.split('_').map(Number)
  return { createdAt: createdAt!, insertedAt: insertedAt! }
}

export function sharedPageRange({ after, before }: SharedPageQuery): MessagePageRange {
  const limit = AI_THREAD_PAGE_MESSAGES
  const start = parsePosition(after)
  if (start) return { direction: 'newer', oldest: { ...start, inclusive: false }, limit }
  const end = parsePosition(before)
  if (end) return { direction: 'older', newest: { ...end, inclusive: false }, limit }
  return { direction: 'newer', limit }
}

export async function loadSharedConversation(token: string, query: SharedPageQuery = {}): Promise<SharedConversation | null> {
  const normalizedToken = token.trim()
  if (!normalizedToken) return null
  const range = sharedPageRange(query)
  const conversation = await getOverlayServerContext()
    .appData.repositories.conversations
    .getPublicConversationPage({ token: normalizedToken, ...range })
  if (!conversation) return null
  const { newest, oldest, complete } = conversation
  const path = `/share/c/${encodeURIComponent(normalizedToken)}`
  // `complete` covers the direction read. The other side has more whenever the link said where to start.
  const hasEarlier = range.direction === 'older' ? !complete : range.oldest !== undefined
  const hasLater = range.direction === 'newer' ? !complete : range.newest !== undefined
  return {
    _id: conversation._id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    sharedAt: conversation.sharedAt,
    earlierHref: hasEarlier && oldest ? `${path}?before=${positionParam(oldest)}` : null,
    laterHref: hasLater && newest ? `${path}?after=${positionParam(newest)}` : null,
    messages: conversation.messages.map((message) => ({
      _id: message._id,
      role: message.role,
      mode: message.mode,
      content: message.content,
      contentType: message.contentType,
      parts: (message.parts ?? null) as SharedConversation['messages'][number]['parts'],
      modelId: message.modelId ?? null,
      variantIndex: message.variantIndex,
      turnId: message.turnId,
      createdAt: message.createdAt,
    })),
  }
}
