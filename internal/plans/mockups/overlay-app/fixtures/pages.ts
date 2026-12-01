import type { MessagePage, MessagePageRange } from '@/shared/chat/message-position'

/** Reads a page the way `convex/lib/messagePages.ts` does, without its byte budget. Takes messages oldest first. */
export function pageOf<Message extends { createdAt: number }>(messages: readonly Message[], { direction, newest, oldest, limit }: MessagePageRange): MessagePage<Message> {
  const compare = (index: number, edge: { createdAt: number; insertedAt: number }) => messages[index]!.createdAt - edge.createdAt || index - edge.insertedAt
  // The first index for which `test` holds, when it holds for every index after it too.
  const first = (test: (index: number) => boolean) => {
    let low = 0
    let high = messages.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (test(middle)) high = middle
      else low = middle + 1
    }
    return low
  }
  const start = oldest ? first((index) => compare(index, oldest) > (oldest.inclusive ? -1 : 0)) : 0
  const end = newest ? first((index) => compare(index, newest) > (newest.inclusive ? 0 : -1)) : messages.length
  const from = direction === 'older' ? Math.max(start, end - limit) : start
  const to = direction === 'older' ? end : Math.min(end, start + limit)
  const page = messages.slice(from, Math.max(from, to)).reverse()
  return {
    messages: page,
    positions: page.map((message, index) => ({ createdAt: message.createdAt, insertedAt: from + page.length - 1 - index })),
    complete: direction === 'older' ? from === start : to === end,
  }
}
