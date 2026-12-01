'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { TimelinePaging } from '@/components/providers/timeline-paging'
import { hasSelection, moveFocusToList } from '../timeline/NearbyRow'
import { captureRoomScrollAnchor, holdRoomScrollAnchor, type RoomScrollAnchor } from './room-message-view'

/**
 * How far past the screen to load and keep, in screens, so both follow the size of the screen and the height of its
 * rows. Pages are kept for twice as far as they load, so moving back and forth never reloads the same page.
 */
const LOAD_AHEAD_SCREENS = 1.5
const KEEP_SCREENS = 3

/** How long the end is held after going to it, unless the reader scrolls. */
const LATEST_SETTLE_MS = 1_000
const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/** Marks the row standing in for an unloaded part of the timeline. */
export const TIMELINE_GAP_ATTRIBUTE = 'data-timeline-gap'

/** The pages to keep, or null to keep them all. `aboveGap` says which side of the gap the reader is on. */
function pagesToKeep(scroller: HTMLElement, { pagesOf }: TimelinePaging, itemAttribute: string,
  gap: { top: number; aboveGap: boolean } | null): ReadonlySet<number> | null {
  const reach = scroller.clientHeight * KEEP_SCREENS
  const frame = scroller.getBoundingClientRect()
  const near = new Set<number>()
  const selected = new Set<number>()
  let focused: readonly number[] = []
  // The newest page never unloads.
  let newest: readonly number[] = []
  for (const row of scroller.querySelectorAll<HTMLElement>(`[${itemAttribute}]`)) {
    const pages = pagesOf.get(row.getAttribute(itemAttribute) ?? '')
    if (!pages) continue
    newest = pages
    if (hasSelection(row)) for (const page of pages) selected.add(page)
    if (row.contains(document.activeElement)) focused = pages
    const { top, bottom } = row.getBoundingClientRect()
    if (bottom < frame.top - reach || top > frame.bottom + reach) continue
    if (gap && (top < gap.top) !== gap.aboveGap) continue
    for (const page of pages) near.add(page)
  }
  const unloads = (page: number) => !near.has(page) && !newest.includes(page)
  if (near.size === 0 || [...selected].some(unloads)) return null
  if (focused.some(unloads)) moveFocusToList(scroller)
  return near
}

/**
 * Loads the page the reader is about to reach and drops the ones they have left far behind. Nothing is dropped while a
 * page that would go has selected text, so it can still be copied.
 */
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
  const keep = pagesToKeep(scroller, paging, itemAttribute, gap ? { top: gap.top, aboveGap } : null)
  if (keep) paging.keepPages(keep)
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
  /** A jump is choosing where the reader goes, so nothing else may move them, and no page may load or unload. */
  const jumping = useRef(false)
  const { pagesOf, latestRequests } = paging

  useLayoutEffect(() => {
    const scroller = ref.current
    if (!scroller || !anchor.current || jumping.current) return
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
      if (!ref.current || jumping.current) return
      remember()
      pageNearReader(ref.current, paging, { loadOlderByItself, itemAttribute })
    })
  }, [itemAttribute, loadOlderByItself, paging, ref, remember])
  // Pages can leave the reader near an edge without scrolling, such as when the newest page fits on one screen.
  useEffect(() => {
    const next = window.requestAnimationFrame(() => {
      if (ref.current && !jumping.current) pageNearReader(ref.current, paging, { loadOlderByItself, itemAttribute })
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
  const settleRef = useRef(() => {})
  useEffect(() => {
    settleRef.current = () => {
      if (!ref.current) return
      remember()
      pageNearReader(ref.current, paging, { loadOlderByItself, itemAttribute })
    }
  }, [itemAttribute, loadOlderByItself, paging, ref, remember])
  /**
   * Stops holding the reader's place, because a jump sets its own. Returns how to end the jump. It never changes, so
   * an effect that uses it isn't run again, which would end the jump, whenever a page loads.
   */
  const startJump = useCallback(() => {
    jumping.current = true
    anchor.current = null
    release.current?.()
    return () => {
      jumping.current = false
      settleRef.current()
    }
  }, [])

  // Follows `showLatest` to the end. Rows change height as they render, so it stays there until they settle.
  const followedRequests = useRef(latestRequests)
  useLayoutEffect(() => {
    const scroller = ref.current
    if (!followLatest || !scroller || followedRequests.current === latestRequests) return
    followedRequests.current = latestRequests
    const endJump = startJump()
    let next = 0
    const stop = () => {
      window.cancelAnimationFrame(next)
      window.clearTimeout(timer)
      for (const event of READER_INPUT) scroller.removeEventListener(event, stop, { capture: true })
      endJump()
    }
    const pin = () => {
      scroller.scrollTop = scroller.scrollHeight
      next = window.requestAnimationFrame(pin)
    }
    const timer = window.setTimeout(stop, LATEST_SETTLE_MS)
    for (const event of READER_INPUT) scroller.addEventListener(event, stop, { capture: true, passive: true })
    pin()
    return stop
  }, [followLatest, latestRequests, ref, startJump])
  return { onScroll, loadOlder, startJump }
}
