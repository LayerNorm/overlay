'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { UIMessage } from 'ai'
import type { DesktopBridge, Results } from '@overlay/desktop-bridge'
import { toast } from '@overlay/ui/primitives'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import {
  captureRoomScrollAnchor, holdRoomScrollAnchor, roomMessageDomId, scrollRoomMessageIntoView, type RoomScrollAnchor,
} from '../collaboration/room-message-view'
import { hasSelection, moveFocusToList } from '../timeline/NearbyRow'
import { LOAD_PAGE_WITHIN_SCREENS, UNLOAD_PAGE_BEYOND_SCREENS } from '@/shared/chat/transcript-limits'
import {
  addNewer, addOlder, applyLatest, keepPages, onlyTail, openAround, openWindow, pageMessages, shortenTail, withoutMessages, type ThreadWindow,
} from './private-thread-window'

export type LoadedThread = Omit<Results['localThreads.get'], 'messages'> & { messages: UIMessage[] }

const HIGHLIGHT_MS = 2_000

/** A message in both the page and the tail is shown from the tail. */
function notIn(tail: readonly UIMessage[], page: LoadedThread): LoadedThread {
  return { ...page, messages: page.messages.filter(message => !tail.some(({ id }) => id === message.id)) }
}

/** Reads a page, or the whole thread on a desktop app without `localThreadPages`. */
export async function readPrivateThread(
  bridge: DesktopBridge, thread: { owner: LocalThreadOwner; threadId: string }, paged: boolean,
  page: { before: string } | { after: string } | { around: string } | Record<string, never> = {},
): Promise<LoadedThread> {
  const result = await bridge.call('localThreads.get', { ...thread, ...(paged ? { page } : {}) })
  return { ...result, messages: result.messages as unknown as UIMessage[] }
}

/**
 * Loads a private thread's pages around the reader and unloads distant ones, without moving their place. `tail` is
 * `useChat`'s list, which always ends with the thread's last message.
 */
export function usePrivateThreadWindow({ bridge, owner, threadId, paged, initial, tail, setTail, running, listRef, isFollowing, startJump, isJumping, onRead }: {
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
  startJump(): () => void
  isJumping(): boolean
  /** Told about each page read after the first, before its messages are shown. */
  onRead(page: LoadedThread): void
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
    anchor.current = node && !isFollowing() && !isJumping() ? captureRoomScrollAnchor(node) : null
    current.current = { ...current.current, view: next }
    setView(next)
  }, [isFollowing, isJumping, listRef])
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
        // The reader may have gone elsewhere meanwhile, and this page no longer connects or would move a jump.
        if (isJumping() || (direction === 'older' ? now.older : now.gapAfter) !== cursor) return
        onRead(notIn(newest, page))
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
  }, [bridge, change, isJumping, onRead, owner, paged, threadId])

  /** Loads a page the reader is near, and unloads those far from them. */
  const check = useCallback(() => {
    const node = listRef.current
    // Loading or unloading around where a jump starts could move it, or drop the page it is going to.
    if (!node || node.clientHeight === 0 || isJumping()) return
    const { view: now, tail: newest } = current.current
    const screen = node.clientHeight
    const frame = node.getBoundingClientRect()
    const place = (message: UIMessage | undefined) => {
      const row = message && document.getElementById(roomMessageDomId(message.id))?.getBoundingClientRect()
      return row ? { top: row.top - frame.top, bottom: row.bottom - frame.top } : null
    }
    /** Unloads pages, unless one that would go has selected text, so it can still be copied. */
    const keep = (kept: ThreadWindow): boolean => {
      if (kept === now) return false
      const rows = now.pages.filter(page => !kept.pages.includes(page)).flat()
        .flatMap(({ id }) => document.getElementById(roomMessageDomId(id)) ?? [])
      if (rows.some(hasSelection)) return false
      if (rows.some(row => row.contains(document.activeElement))) moveFocusToList(node)
      change(kept)
      return true
    }
    const tailTop = place(newest[0])?.top
    // Scrolled past the unloaded messages to the newest ones: start again from there.
    if (now.gapAfter && tailTop !== undefined && tailTop < 0 && keep(onlyTail(now, newest))) return
    const near = (page: UIMessage[]) => {
      // An empty message has no row, so measure from the page's outermost ones that do.
      const rows = page.map(place).filter(row => row !== null)
      return rows.length === 0 || (rows.at(-1)!.bottom > -UNLOAD_PAGE_BEYOND_SCREENS * screen
        && rows[0]!.top < (1 + UNLOAD_PAGE_BEYOND_SCREENS) * screen)
    }
    const first = now.pages.findIndex(near)
    if (first < 0 ? now.pages.length > 0 : first > 0 || !near(now.pages.at(-1) ?? [])) {
      if (keep(first < 0 ? onlyTail(now, newest) : keepPages(now, first, now.pages.findLastIndex(near) + 1, newest))) return
    }
    if (busy.current || failed) return
    if (now.gapAfter && (place(now.pages.at(-1)?.at(-1))?.bottom ?? Infinity) < (1 + LOAD_PAGE_WITHIN_SCREENS) * screen) load('newer')
    else if (now.older && node.scrollTop < LOAD_PAGE_WITHIN_SCREENS * screen) load('older')
  }, [change, failed, isJumping, listRef, load])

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
    onRead(latest)
    change(next.view)
    setTail(next.tail)
    return latest
  }, [bridge, change, onRead, owner, paged, setTail, threadId])

  /** Takes messages deleted on the computer off the page. */
  const remove = useCallback((messageIds: readonly string[]) => {
    const next = withoutMessages(current.current.view, current.current.tail, new Set(messageIds))
    change(next.view)
    current.current = next
    setTail(next.tail)
  }, [change, setTail])

  /** Reads one message's page again and uses it wherever its messages are loaded, because one of them changed. */
  const reread = useCallback(async (messageId: string): Promise<void> => {
    const page = await readPrivateThread(bridge, { owner, threadId }, paged, { around: messageId })
    onRead(page)
    const { view: before, tail: newest } = current.current
    const fresh = new Map(page.messages.map(message => [message.id, message]))
    const use = (messages: UIMessage[]) => messages.map(message => fresh.get(message.id) ?? message)
    change({ ...before, pages: before.pages.map(use) })
    if (newest.some(message => fresh.has(message.id))) setTail(use(newest))
  }, [bridge, change, onRead, owner, paged, setTail, threadId])

  const [highlighted, setHighlighted] = useState<string | null>(null)
  useEffect(() => {
    if (!highlighted) return
    const timer = window.setTimeout(() => setHighlighted(null), HIGHLIGHT_MS)
    return () => window.clearTimeout(timer)
  }, [highlighted])
  /** The message to scroll to once its row is there. */
  const [opening, setOpening] = useState<{ messageId: string; instant: boolean; endJump: () => void } | null>(null)
  const latestOpen = useRef<{ endJump(): void } | null>(null)
  useEffect(() => {
    if (!opening) return
    const { messageId, instant, endJump } = opening
    // Two frames, as in rooms: one for the rows, one for their sizes.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const row = document.getElementById(roomMessageDomId(messageId))
        if (row) scrollRoomMessageIntoView(row, { instant, onSettled: endJump })
        else endJump()
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [opening])

  /**
   * Goes to any message and highlights it, loading the page around it first if needed. False if it isn't in this
   * thread any more; it throws if the page can't be loaded. Until the jump ends, pages don't load or unload and nothing else moves the reader. The newest
   * messages stay loaded, with the live reply or a waiting request. Going elsewhere meanwhile cancels the jump.
   */
  const openMessage = useCallback(async (messageId: string): Promise<boolean> => {
    releaseAnchor.current?.()
    anchor.current = null
    const endJump = startJump()
    const open = { endJump }
    latestOpen.current = open
    const { view: before, tail: newest } = current.current
    const loaded = [...pageMessages(before, newest), ...newest].some(message => message.id === messageId)
    try {
      if (!loaded) {
        if (!paged) {
          endJump()
          return false
        }
        const page = await readPrivateThread(bridge, { owner, threadId }, paged, { around: messageId })
        if (latestOpen.current !== open) return true
        if (page.messages.length === 0) {
          endJump()
          return false
        }
        // It can be among the newest messages by now, if they were read again while this page loaded.
        const { tail: newestNow } = current.current
        if (!newestNow.some(message => message.id === messageId)) {
          onRead(notIn(newestNow, page))
          change(openAround(page, newestNow))
        }
      }
      setFailed(false)
      setHighlighted(messageId)
      setOpening({ messageId, instant: !loaded, endJump })
      return true
    } catch (error) {
      endJump()
      throw error
    }
  }, [bridge, change, onRead, owner, paged, startJump, threadId])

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
    remove,
    reread,
    openMessage,
    /** The message `openMessage` just went to. */
    highlighted,
    showLatest: useCallback(() => {
      latestOpen.current?.endJump()
      latestOpen.current = null
      setOpening(null)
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
