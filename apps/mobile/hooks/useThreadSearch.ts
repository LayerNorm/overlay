import { useCallback, useEffect, useRef, useState } from 'react'
import { findMatches, type ThreadSearch, type ThreadSearchMatch } from '../services/threadSearch'

const SEARCH_AFTER_MS = 200

type Found = { query: string; matches: ThreadSearchMatch[]; cursor: string | null; failed: boolean }

/** Searches a thread as the reader types. `search` must be the same function until the thread changes. */
export function useThreadSearch(search: ThreadSearch, query: string, enabled: boolean) {
  const [found, setFound] = useState<Found | null>(null)
  const [loading, setLoading] = useState(false)
  // Only the latest search may show its results.
  const latest = useRef(0)
  const words = query.trim()

  const run = useCallback(async (text: string, cursor: string | null) => {
    const request = ++latest.current
    const isCurrent = () => latest.current === request
    setLoading(true)
    try {
      const page = await findMatches(search, text, cursor, isCurrent)
      if (page) setFound(current => ({
        query: text, cursor: page.cursor, failed: false,
        matches: cursor && current?.query === text ? [...current.matches, ...page.matches] : page.matches,
      }))
    } catch {
      if (isCurrent()) setFound(current => cursor && current ? { ...current, failed: true } : { query: text, matches: [], cursor: null, failed: true })
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [search])

  useEffect(() => {
    if (!enabled || !words) return
    const timer = setTimeout(() => void run(words, null), SEARCH_AFTER_MS)
    return () => {
      clearTimeout(timer)
      latest.current += 1
    }
  }, [enabled, run, words])

  const shown = enabled && words && found?.query === words ? found : null
  return {
    words,
    matches: shown?.matches ?? [],
    failed: shown?.failed ?? false,
    searching: enabled && Boolean(words) && !shown,
    hasMore: Boolean(shown?.cursor),
    loadingMore: Boolean(shown) && loading,
    showMore: () => { if (shown?.cursor && !loading) void run(words, shown.cursor) },
    retry: () => { if (enabled && words) { setFound(null); void run(words, null) } },
  }
}
