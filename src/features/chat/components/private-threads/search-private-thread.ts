import type { DesktopBridge } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { NO_THREAD_SEARCH, type ThreadSearch } from '@/components/providers/thread-search'

/** The most Overlay Desktop accepts. */
const MAX_SEARCH_CHARACTERS = 500

/**
 * Searches what the person and the agent said in one private thread, on this computer. Every word must match whole, in
 * any order and any case; the newest message comes first. While older messages are still being indexed, a page can be
 * empty and still have a cursor. Each request then waits briefly for indexing, and pages never skip a match.
 */
export function privateThreadSearch({ bridge, owner, threadId, agentName }: {
  /** From `useLocalThreadPages`. Null on older desktop apps, which can't search. */
  bridge: DesktopBridge | null
  owner: LocalThreadOwner
  threadId: string
  agentName: string
}): ThreadSearch {
  if (!bridge) return NO_THREAD_SEARCH
  return async (words, cursor) => {
    const { results, next } = await bridge.call('localThreads.search', {
      owner, threadId, words: words.slice(0, MAX_SEARCH_CHARACTERS), ...(cursor ? { after: cursor } : {}),
    })
    return {
      matches: results.map(({ messageId, from, excerpt }) => ({
        id: messageId, key: messageId, author: from === 'person' ? 'You' : agentName, excerpt, createdAt: null,
      })),
      cursor: next,
    }
  }
}
