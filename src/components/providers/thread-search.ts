export type ThreadSearchMatch = {
  /** What opening the result needs: a message in rooms and private threads, a turn in personal chats. */
  id: string
  /** Unique among results, as several can be in one turn. */
  key: string
  author: string
  excerpt: string
  /** Null when the thread doesn't keep times. */
  createdAt: number | null
}

/** Searches one whole thread. A page can be empty and still have more after it. */
export type ThreadSearch = (query: string, cursor: string | null) => Promise<{ matches: ThreadSearchMatch[]; cursor: string | null }>

export const NO_THREAD_SEARCH: ThreadSearch = async () => ({ matches: [], cursor: null })
