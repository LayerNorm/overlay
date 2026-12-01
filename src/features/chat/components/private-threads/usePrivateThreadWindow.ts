'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { UIMessage } from 'ai'
import type { DesktopBridge, Results } from '@overlay/desktop-bridge'
import { toast } from '@overlay/ui/primitives'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { captureRoomScrollAnchor, holdRoomScrollAnchor, roomMessageDomId, type RoomScrollAnchor } from '../collaboration/room-message-view'
import { LOAD_PAGE_WITHIN_SCREENS, UNLOAD_PAGE_BEYOND_SCREENS } from '@/shared/chat/transcript-limits'
import {
  addNewer, addOlder, applyLatest, keepPages, onlyTail, openWindow, pageMessages, shortenTail, type ThreadWindow,
} from './private-thread-window'

export type LoadedThread = Omit<Results['localThreads.get'], 'messages'> & { messages: UIMessage[] }

/** Reads a page, or the whole thread on a desktop app without `localThreadPages`. */
export async function readPrivateThread(
  bridge: DesktopBridge, thread: { owner: LocalThreadOwner; threadId: string }, paged: boolean,
  page: { before: string } | { after: string } | Record<string, never> = {},
): Promise<LoadedThread> {
  const result = await bridge.call('localThreads.get', { ...thread, ...(paged ? { page } : {}) })
  return { ...result, messages: result.messages as unknown as UIMessage[] }
}

/**
 * Loads a private thread's pages around the reader and unloads distant ones, without moving their place. `tail` is
 * `useChat`'s list, which always ends with the thread's last message.
 */
export function usePrivateThreadWindow({ bridge, owner, threadId, paged, initial, tail, setTail, running, listRef, isFollowing }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  threadId: string
  paged: boolean
  initial: LoadedThread
  tail: UIMessage[]
  setTail(messages: UIMessage[]): void
  running: boolean
  listRef: RefObject<HTMLDivElement | null>
  /** The list is kept at its end, so it needs no other place to hold. */
  isFollowing(): boolean
}) {
  const [view, setView] = useState<ThreadWindow>(() => openWindow(initial))
  const [loading, setLoading] = useState<'older' | 'newer' | null>(null)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)
  const current = useRef({ view, tail })
  useLayoutEffect(() => { current.current = { view, tail } }, [tail, view])
  const anchor = useRef<RoomScrollAnchor | null>(null)
  const releaseAnchor = useRef<(() => void) | null>(null)
  useEffect(() => () => releaseAnchor.current?.(), [])

  /** Changes the loaded pages and keeps the first visible message where it is. */
  const change = useCallback((next: ThreadWindow) => {
    const node = listRef.current
    if (next === current.current.view) return
    anchor.current = node && !isFollowing() ? captureRoomScrollAnchor(node) : null
    current.current = { ...current.current, view: next }
    setView(next)
  }, [isFollowing, listRef])
  useLayoutEffect(() => {
    const node = listRef.current
    if (!node || !anchor.current) return
    releaseAnchor.current?.()
    releaseAnchor.current = holdRoomScrollAnchor(node, anchor.current)
    anchor.current = null
  }, [listRef, view])

  const load = useCallback((direction: 'older' | 'newer') => {
    const { older, gapAfter } = current.current.view
    const cursor = direction === 'older' ? older : gapAfter
    if (busy.current || !cursor) return
    busy.current = true
    setLoading(direction)
    setFailed(false)
    readPrivateThread(bridge, { owner, threadId }, paged, direction === 'older' ? { before: cursor } : { after: cursor })
      .then((page) => {
        const { view: now, tail: newest } = current.current
        // The reader may have gone back to the latest meanwhile, and this page no longer connects.
        if ((direction === 'older' ? now.older : now.gapAfter) !== cursor) return
        change(direction === 'older' ? addOlder(now, page) : addNewer(now, page, newest))
      })
      .catch((error: unknown) => {
        setFailed(true)
        toast.error(error instanceof Error ? error.message : 'Couldn’t load more of this thread.')
      })
      .finally(() => {
        busy.current = false
        setLoading(null)
      })
  }, [bridge, change, owner, paged, threadId])

  /** Loads a page the reader is near, and unloads those far from them. */
  const check = useCallback(() => {
    const node = listRef.current
    if (!node || node.clientHeight === 0) return
    const { view: now, tail: newest } = current.current
    const screen = node.clientHeight
    const frame = node.getBoundingClientRect()
    const place = (message: UIMessage | undefined) => {
      const row = message && document.getElementById(roomMessageDomId(message.id))?.getBoundingClientRect()
      return row ? { top: row.top - frame.top, bottom: row.bottom - frame.top } : null
    }
    const tailTop = place(newest[0])?.top
    // Scrolled past the unloaded messages to the newest ones: start again from there.
    if (now.gapAfter && tailTop !== undefined && tailTop < 0) {
      change(onlyTail(now, newest))
      return
    }
    const near = (page: UIMessage[]) => {
      // An empty message has no row, so measure from the page's outermost ones that do.
      const rows = page.map(place).filter(row => row !== null)
      return rows.length === 0 || (rows.at(-1)!.bottom > -UNLOAD_PAGE_BEYOND_SCREENS * screen
        && rows[0]!.top < (1 + UNLOAD_PAGE_BEYOND_SCREENS) * screen)
    }
    const first = now.pages.findIndex(near)
    if (first < 0 ? now.pages.length > 0 : first > 0 || !near(now.pages.at(-1) ?? [])) {
      const kept = first < 0 ? onlyTail(now, newest) : keepPages(now, first, now.pages.findLastIndex(near) + 1, newest)
      if (kept !== now) {
        change(kept)
        return
      }
    }
    if (busy.current || failed) return
    if (now.gapAfter && (place(now.pages.at(-1)?.at(-1))?.bottom ?? Infinity) < (1 + LOAD_PAGE_WITHIN_SCREENS) * screen) load('newer')
    else if (now.older && node.scrollTop < LOAD_PAGE_WITHIN_SCREENS * screen) load('older')
  }, [change, failed, listRef, load])

  // Each change can leave the reader near another edge. While a reply streams, nothing here changes.
  useEffect(() => {
    const frame = requestAnimationFrame(check)
    return () => cancelAnimationFrame(frame)
  }, [check, loading, view])

  useEffect(() => {
    if (!paged || running) return
    const next = shortenTail(current.current.view, tail)
    if (next.tail === tail) return
    // The pages first: `useChat` reports its change a moment later, and a message in both is listed once.
    change(next.view)
    setTail(next.tail)
  }, [change, paged, running, setTail, tail])

  /** Takes the thread as it is saved on the computer. */
  const refresh = useCallback(async (): Promise<LoadedThread> => {
    const latest = await readPrivateThread(bridge, { owner, threadId }, paged)
    const next = paged
      ? applyLatest(current.current.view, current.current.tail, latest)
      : { view: current.current.view, tail: latest.messages }
    change(next.view)
    setTail(next.tail)
    return latest
  }, [bridge, change, owner, paged, setTail, threadId])

  const pages = useMemo(() => pageMessages(view, tail), [tail, view])
  return {
    /** Loaded messages before the tail, oldest first. */
    pages,
    hasOlder: view.older !== null,
    /** Messages between `pages` and the tail are unloaded. */
    hasGap: view.gapAfter !== null,
    loading,
    load,
    check,
    refresh,
    showLatest: useCallback(() => {
      // Going to the end: there is no place to hold.
      const { view: now, tail: newest } = current.current
      if (now.gapAfter) {
        change(onlyTail(now, newest))
        anchor.current = null
      }
      releaseAnchor.current?.()
    }, [change]),
  }
}
