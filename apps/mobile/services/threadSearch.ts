import { api, queryConvex, type Id } from './convexClient'

export type ThreadSearchMatch = {
  /** What opening the result needs: a message in rooms, a turn in personal chats. */
  id: string
  /** Unique among results, as several can be in one turn. */
  key: string
  role: 'user' | 'assistant'
  authorName: string | null
  authorPrincipalId: string | null
  excerpt: string
  createdAt: number
}
export type ThreadSearchPage = { matches: ThreadSearchMatch[]; cursor: string | null }

/** Searches one whole thread, however much of it is loaded. A page can be empty and still have more after it. */
export type ThreadSearch = (query: string, cursor: string | null) => Promise<ThreadSearchPage>

export function roomSearch(workspaceId: string, conversationId: string): ThreadSearch {
  return async (query, cursor) => {
    const page = await queryConvex(api.collaboration.rooms.search, {
      workspaceId, conversationId: conversationId as Id<'conversations'>, query, cursor,
    })
    return { cursor: page.cursor, matches: page.matches.map(({ messageId, role, authorName, authorPrincipalId, excerpt, createdAt }) => ({
      id: messageId, key: messageId, role, authorName, authorPrincipalId, excerpt, createdAt,
    })) }
  }
}

export function personalChatSearch(workspaceId: string, conversationId: string): ThreadSearch {
  return async (query, cursor) => {
    const page = await queryConvex(api.chat.personal.search, {
      workspaceId, conversationId: conversationId as Id<'conversations'>, query, cursor,
    })
    return { cursor: page.cursor, matches: page.matches.map(({ messageId, turnId, role, excerpt, createdAt }) => ({
      id: turnId, key: messageId, role, authorName: role === 'user' ? 'You' : 'Overlay', authorPrincipalId: null, excerpt, createdAt,
    })) }
  }
}

/** Skips empty pages, so no matches really means none. Null once nobody wants the answer. */
export async function findMatches(search: ThreadSearch, query: string, cursor: string | null, isCurrent: () => boolean): Promise<ThreadSearchPage | null> {
  let next = cursor
  do {
    const page = await search(query, next)
    if (!isCurrent()) return null
    if (page.matches.length || !page.cursor) return page
    next = page.cursor
  } while (true)
}
