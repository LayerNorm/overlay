'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { TimelinePaging } from '@/components/providers/timeline-paging'
import { captureRoomScrollAnchor, holdRoomScrollAnchor, type RoomScrollAnchor } from './room-message-view'

/**
 * How far past the screen to load and keep, in screens, so both follow the size of the screen and the height of its
 * rows. Pages are kept for twice as far as they load, so moving back and forth never reloads the same page.
 */
const LOAD_AHEAD_SCREENS = 1.5
const KEEP_SCREENS = 3

/** Marks the row standing in for an unloaded part of the timeline. */
export const TIMELINE_GAP_ATTRIBUTE = 'data-timeline-gap'

/** Loads the page the reader is about to reach and drops the ones they have left far behind. */
export function pageNearReader(scroller: HTMLElement, paging: TimelinePaging, {
  loadOlderByItself = true, itemAttribute = 'data-room-message',
}: {
  loadOlderByItself?: boolean
  /** The attribute holding each item's id. */
  itemAttribute?: 'data-room-message' | 'data-exchange-turn'
} = {}): void {
  const height = scroller.clientHeight
  if (height === 0 || paging.pagesOf.size === 0) return
  const frame = scroller.getBoundingClientRect()
  const middle = frame.top + height / 2
  const gap = scroller.querySelector<HTMLElement>(`[${TIMELINE_GAP_ATTRIBUTE}]`)?.getBoundingClientRect()
  // Only one side of the gap counts as near: the one the reader is on.
  const aboveGap = gap !== undefined && middle <= gap.top
  const near = new Set<number>()
  for (const row of scroller.querySelectorAll<HTMLElement>(`[${itemAttribute}]`)) {
    const rect = row.getBoundingClientRect()
    if (rect.bottom < frame.top - height * KEEP_SCREENS || rect.top > frame.bottom + height * KEEP_SCREENS) continue
    if (gap && (rect.top < gap.top) !== aboveGap) continue
    for (const page of paging.pagesOf.get(row.getAttribute(itemAttribute) ?? '') ?? []) near.add(page)
  }
  if (near.size) paging.keepPages(near)
  if (aboveGap && !paging.loadingGap && gap.top < frame.bottom + height * LOAD_AHEAD_SCREENS) paging.loadNewer()
  if (loadOlderByItself && paging.hasOlder && !paging.loadingOlder && (!gap || aboveGap)
    && scroller.scrollTop < height * LOAD_AHEAD_SCREENS) paging.loadOlder()
}

/**
 * Paging for a timeline without the room's own scrolling rules. It keeps the reader's item in place while pages load
 * and unload. `followLatest` leaves the newest items to the scroller while the reader is at the end.
 */
export function useTimelineScroll(ref: RefObject<HTMLDivElement | null>, paging: TimelinePaging, {
  loadOlderByItself = true, itemAttribute = 'data-room-message', followLatest = false,
}: {
  loadOlderByItself?: boolean
  itemAttribute?: 'data-room-message' | 'data-exchange-turn'
  followLatest?: boolean
} = {}) {
  const anchor = useRef<RoomScrollAnchor | null>(null)
  const release = useRef<(() => void) | null>(null)
  const frame = useRef<number | null>(null)
  const { pagesOf } = paging

  useLayoutEffect(() => {
    const scroller = ref.current
    if (!scroller || !anchor.current) return
    release.current?.()
    release.current = holdRoomScrollAnchor(scroller, anchor.current,
      id => scroller.querySelector(`[${itemAttribute}="${CSS.escape(id)}"]`))
  }, [itemAttribute, pagesOf, ref])

  const remember = useCallback(() => {
    const scroller = ref.current
    if (!scroller) return
    const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 96
    anchor.current = followLatest && atEnd ? null : captureRoomScrollAnchor(scroller, id => pagesOf.has(id), itemAttribute)
  }, [followLatest, itemAttribute, pagesOf, ref])
  const onScroll = useCallback(() => {
    if (frame.current !== null) return
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null
      if (!ref.current) return
      remember()
      pageNearReader(ref.current, paging, { loadOlderByItself, itemAttribute })
    })
  }, [itemAttribute, loadOlderByItself, paging, ref, remember])
  // Pages can leave the reader near an edge without scrolling, such as when the newest page fits on one screen.
  useEffect(() => {
    const next = window.requestAnimationFrame(() => {
      if (ref.current) pageNearReader(ref.current, paging, { loadOlderByItself, itemAttribute })
    })
    return () => window.cancelAnimationFrame(next)
  }, [itemAttribute, loadOlderByItself, paging, ref])
  useEffect(() => () => {
    release.current?.()
    if (frame.current !== null) window.cancelAnimationFrame(frame.current)
  }, [])

  const loadOlder = useCallback(() => {
    remember()
    paging.loadOlder()
  }, [paging, remember])
  /** A jump sets its own place, so stop holding the old one. */
  const forgetPlace = useCallback(() => {
    anchor.current = null
    release.current?.()
  }, [])
  return { onScroll, loadOlder, forgetPlace }
}
