import { getConvexSize, v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'
import { MAX_PAGE_BYTES, MAX_PAGE_MESSAGES } from '@/shared/chat/transcript-limits'
import { comparePositions, type MessagePage, type MessagePageRange, type MessagePosition, type PageEdge } from '@/shared/chat/message-position'
import { REMOTE_TEXT_CHUNK_CHARS } from './remoteMessageText'

const pageEdge = v.object({ createdAt: v.number(), insertedAt: v.number(), inclusive: v.boolean() })

/** Mirrors `MessagePageRange`. */
export const messagePageArgs = {
  direction: v.union(v.literal('older'), v.literal('newer')),
  newest: v.optional(pageEdge),
  oldest: v.optional(pageEdge),
  limit: v.number(),
}
type Message = Doc<'conversationMessages'>

export function messagePosition(message: Pick<Message, 'createdAt' | '_creationTime'>): MessagePosition {
  return { createdAt: message.createdAt, insertedAt: message._creationTime }
}

export const EMPTY_MESSAGE_PAGE: MessagePage<never> = { messages: [], positions: [], complete: true }

type Slice = { createdAt?: number; newest?: PageEdge; oldest?: PageEdge }

/**
 * An index range can only bound its last field, so a page that starts or ends among messages with the same
 * `createdAt` is read as up to three ranges: the ties at the newest edge, the times between, and the ties at the
 * oldest edge. Newest first.
 */
function slices({ newest, oldest }: Pick<MessagePageRange, 'newest' | 'oldest'>): Slice[] {
  if (newest && oldest && newest.createdAt === oldest.createdAt) return [{ createdAt: newest.createdAt, newest, oldest }]
  return [
    ...(newest ? [{ createdAt: newest.createdAt, newest }] : []),
    { newest, oldest },
    ...(oldest ? [{ createdAt: oldest.createdAt, oldest }] : []),
  ]
}

function readSlice(ctx: QueryCtx, scope: MessageScope, slice: Slice, order: 'asc' | 'desc') {
  const messages = ctx.db.query('conversationMessages')
  const { createdAt, newest, oldest } = slice
  // Both indexes end in createdAt, then the insertion time Convex adds to every index.
  if (scope.timeline === 'all') {
    return messages.withIndex('by_conversationId_createdAt', q => {
      const thread = q.eq('conversationId', scope.conversationId)
      if (createdAt !== undefined) {
        const ties = thread.eq('createdAt', createdAt)
        const after = oldest ? oldest.inclusive ? ties.gte('_creationTime', oldest.insertedAt) : ties.gt('_creationTime', oldest.insertedAt) : ties
        return newest ? newest.inclusive ? after.lte('_creationTime', newest.insertedAt) : after.lt('_creationTime', newest.insertedAt) : after
      }
      const after = oldest ? thread.gt('createdAt', oldest.createdAt) : thread
      return newest ? after.lt('createdAt', newest.createdAt) : after
    }).order(order)
  }
  return messages.withIndex('by_conversationId_threadRootMessageId_createdAt', q => {
    const thread = q.eq('conversationId', scope.conversationId).eq('threadRootMessageId', scope.threadRootMessageId)
    if (createdAt !== undefined) {
      const ties = thread.eq('createdAt', createdAt)
      const after = oldest ? oldest.inclusive ? ties.gte('_creationTime', oldest.insertedAt) : ties.gt('_creationTime', oldest.insertedAt) : ties
      return newest ? newest.inclusive ? after.lte('_creationTime', newest.insertedAt) : after.lt('_creationTime', newest.insertedAt) : after
    }
    const after = oldest ? thread.gt('createdAt', oldest.createdAt) : thread
    return newest ? after.lt('createdAt', newest.createdAt) : after
  }).order(order)
}

type MessageScope =
  /** Every message in the conversation, for personal chats. */
  | { timeline: 'all'; conversationId: Id<'conversations'> }
  /** A room's main timeline, or one reply thread. */
  | { timeline: 'room'; conversationId: Id<'conversations'>; threadRootMessageId?: Id<'conversationMessages'> }

/** What a message costs to send, including text kept in separate rows until it is read. */
export function messageBytes(message: Message): number {
  return getConvexSize(message) + (message.remoteTextStored?.chunks ?? 0) * REMOTE_TEXT_CHUNK_CHARS
}

/**
 * Reads one page of a thread, newest first whichever way it was read. It stops at the message limit or the byte
 * budget, whichever comes first, but always returns at least one message so every page makes progress.
 * Call only after the conversation's access check.
 */
export async function readMessagePage(ctx: QueryCtx, scope: MessageScope, args: MessagePageRange):
Promise<MessagePage<Message>> {
  const limit = Number.isFinite(args.limit) ? Math.max(1, Math.min(MAX_PAGE_MESSAGES, Math.floor(args.limit))) : 1
  if (args.newest && args.oldest) {
    const span = comparePositions(args.newest, args.oldest)
    if (span < 0 || (span === 0 && !(args.newest.inclusive && args.oldest.inclusive))) return EMPTY_MESSAGE_PAGE
  }
  const ranges = slices(args)
  if (args.direction === 'newer') ranges.reverse()
  const messages: Message[] = []
  let bytes = 0
  let complete = true
  read: for (const range of ranges) {
    for await (const message of readSlice(ctx, scope, range, args.direction === 'older' ? 'desc' : 'asc')) {
      const size = messageBytes(message)
      if (messages.length && (messages.length >= limit || bytes + size > MAX_PAGE_BYTES)) {
        complete = false
        break read
      }
      messages.push(message)
      bytes += size
    }
  }
  if (args.direction === 'newer') messages.reverse()
  return { messages, positions: messages.map(messagePosition), complete }
}
