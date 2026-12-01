import { useCallback, useMemo, useState } from 'react'

/** What one timeline has loaded and how to move it. Its items are messages in rooms, and turns in personal chats. */
export type TimelinePaging = {
  hasOlder: boolean
  loadingOlder: boolean
  loadOlder: () => void
  /** The last item before an unloaded part of the timeline, or null when everything on screen is joined up. */
  gapAfterId: string | null
  loadingGap: boolean
  loadNewer: () => void
  /** Drops what is being read elsewhere and goes back to the newest items. */
  showLatest: () => void
  /** Goes up each time `showLatest` is called, so the scroller can follow it to the end. */
  latestRequests: number
  /** Which pages each loaded item is on. A turn can be on two. */
  pagesOf: ReadonlyMap<string, readonly number[]>
  /** Drops every page but these and the newest one. */
  keepPages: (near: ReadonlySet<number>) => void
}

const NOOP = () => undefined
export const NO_TIMELINE_PAGING: TimelinePaging = {
  hasOlder: false, loadingOlder: false, loadOlder: NOOP, gapAfterId: null, loadingGap: false,
  loadNewer: NOOP, showLatest: NOOP, latestRequests: 0, pagesOf: new Map(), keepPages: NOOP,
}

/** `idOf` must be the same function on every render. */
export function useTimelinePaging<Message>(timeline: Omit<TimelinePaging, 'gapAfterId' | 'pagesOf' | 'latestRequests'> & {
  gap: boolean
  liveCount: number
  rows: ReadonlyArray<{ message: Message; pageId: number }>
}, idOf: (message: Message) => string): TimelinePaging {
  const { rows, liveCount, gap, hasOlder, loadingOlder, loadOlder, loadingGap, loadNewer, showLatest: dropReading, keepPages } = timeline
  const [latestRequests, setLatestRequests] = useState(0)
  const showLatest = useCallback(() => {
    dropReading()
    setLatestRequests(count => count + 1)
  }, [dropReading])
  return useMemo(() => {
    const pagesOf = new Map<string, number[]>()
    for (const { message, pageId } of rows) {
      const pages = pagesOf.get(idOf(message))
      if (!pages) pagesOf.set(idOf(message), [pageId])
      else if (!pages.includes(pageId)) pages.push(pageId)
    }
    const beforeGap = gap ? rows[liveCount] : undefined
    return {
      hasOlder, loadingOlder, loadOlder, loadingGap, loadNewer, showLatest, latestRequests, keepPages, pagesOf,
      gapAfterId: beforeGap ? idOf(beforeGap.message) : null,
    }
  }, [gap, hasOlder, idOf, keepPages, liveCount, loadNewer, loadOlder, loadingGap, loadingOlder, rows, showLatest, latestRequests])
}
