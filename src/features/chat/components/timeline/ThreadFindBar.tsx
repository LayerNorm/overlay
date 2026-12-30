'use client'

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import type { ThreadSearch, ThreadSearchMatch } from '@/components/providers/thread-search'
import { findRequest, type FindRequest } from '@/shared/chat/find-request'
import { clearFind, paintFind, rangesIn } from './find-highlight'

const SEARCH_AFTER_MS = 200
/** Stepping through more than this by hand isn't useful, and each page is a request. */
const MAX_MATCHES = 200
const LOOK_EVERY_MS = 100
const LOOK_FOR_MS = 4_000
/** How long a link gets to show its message before the bar opens it. */
const LINK_WAIT_MS = 2_500
const CLEAR_OF_HEADER_PX = 80

type Found = { query: string; matches: ThreadSearchMatch[]; done: boolean; failed: boolean }

/** In thread order. A private thread keeps no times and lists its newest match first. */
function inThreadOrder(matches: ThreadSearchMatch[]): ThreadSearchMatch[] {
  if (matches.some(match => match.createdAt === null)) return matches.toReversed()
  return matches.toSorted((a, b) => a.createdAt! - b.createdAt!)
}

/** Where the reader is: the first match at or below the top of what they see, or the newest. */
function nearestMatch(matches: ThreadSearchMatch[], rowOf: (id: string) => Element | null): ThreadSearchMatch | undefined {
  return matches.find(({ id }) => {
    const row = rowOf(id)
    return row && row.getBoundingClientRect().bottom > CLEAR_OF_HEADER_PX
  }) ?? matches.at(-1)
}

/** Opens the folded steps in a reply, where the words may be. Menus are left alone. */
function unfold(row: Element): boolean {
  const folded = [...row.querySelectorAll<HTMLElement>('button[aria-expanded="false"]:not([aria-haspopup])')]
  for (const button of folded) button.click()
  return folded.length > 0
}

function scrollerOf(row: Element): Element {
  for (let node = row.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  }
  return document.documentElement
}

/** Once the message is on screen and still, brings the words themselves into view. Returns a way to give up. */
function settleOnWords({ rowOf, query, onMissing }: { rowOf(): Element | null; query: string; onMissing?(): void }): () => void {
  const started = Date.now()
  let lastTop: number | null = null
  let unfolded = false
  let missing = onMissing
  const timer = window.setInterval(() => {
    const waited = Date.now() - started
    if (waited > LOOK_FOR_MS + (onMissing ? LINK_WAIT_MS : 0)) return window.clearInterval(timer)
    const row = rowOf()
    if (!row) {
      if (missing && waited > LINK_WAIT_MS) { missing(); missing = undefined }
      return
    }
    const { top } = row.getBoundingClientRect()
    const still = lastTop !== null && Math.abs(top - lastTop) < 1
    lastTop = top
    if (!still || row.getAttribute('data-nearby-row') === 'empty') return
    const range = rangesIn(row, query)[0]
    if (!range) {
      if (!unfolded) { unfolded = true; unfold(row) }
      return
    }
    window.clearInterval(timer)
    const scroller = scrollerOf(row)
    const view = scroller.getBoundingClientRect()
    const words = range.getBoundingClientRect()
    if (words.top < view.top + CLEAR_OF_HEADER_PX || words.bottom > view.bottom - 24) {
      scroller.scrollTop += words.top - view.top - view.height / 2
    }
  }, LOOK_EVERY_MS)
  return () => window.clearInterval(timer)
}

/**
 * Finds words in a whole thread, however much of it is loaded, and steps through the messages that have them. It sits
 * in the thread's header, over its buttons. The browser's own find can't see messages that aren't loaded, so Command or
 * Control F opens this instead; pressing it again in the bar uses the browser's.
 */
export function ThreadFindBar({ open, onOpenChange, conversationId, search, rowOf, onOpenResult }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The thread, for a find asked for from elsewhere. */
  conversationId: string
  search: ThreadSearch
  /** A match's row, if it is on the page. */
  rowOf: (id: string) => Element | null
  /** Shows a match, loading the messages around it first if needed. */
  onOpenResult: (id: string) => void
}) {
  const [request, setRequest] = useState<FindRequest | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const take = useEffectEvent(() => {
    const next = findRequest.take(conversationId)
    if (!next) return
    setRequest(next)
    onOpenChange(true)
  })
  useEffect(() => {
    queueMicrotask(take)
    return findRequest.listen(() => queueMicrotask(take))
  }, [conversationId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key.toLowerCase() !== 'f' || event.shiftKey || event.altKey
        || !(event.metaKey !== event.ctrlKey) || document.querySelector('[role="dialog"][data-state="open"]')) return
      if (open && document.activeElement === inputRef.current) return
      event.preventDefault()
      if (open) inputRef.current?.select()
      else onOpenChange(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onOpenChange, open])

  if (!open) return null
  return (
    <OpenFindBar key={request ? `${request.query}:${request.id}` : 'typed'} request={request} inputRef={inputRef}
      search={search} rowOf={rowOf} onOpenResult={onOpenResult}
      onClose={() => { setRequest(null); onOpenChange(false) }} />
  )
}

function OpenFindBar({ request, inputRef, search, rowOf, onOpenResult, onClose }: {
  request: FindRequest | null
  inputRef: React.RefObject<HTMLInputElement | null>
  onClose: () => void
} & Pick<Parameters<typeof ThreadFindBar>[0], 'search' | 'rowOf' | 'onOpenResult'>) {
  const [query, setQuery] = useState(request?.query ?? '')
  const [found, setFound] = useState<Found | null>(null)
  const [at, setAt] = useState<{ key: string; id: string } | null>(null)
  /** Used once: the first search of a find asked for from elsewhere starts at its match. */
  const wantedRef = useRef(request)
  const returnTo = useRef<Element | null>(null)
  const words = query.trim()

  const goTo = (match: ThreadSearchMatch | undefined, linked = false) => {
    setAt(match ? { key: match.key, id: match.id } : null)
    if (match && !linked) onOpenResult(match.id)
  }
  const startAt = useEffectEvent(goTo)
  const nearest = useEffectEvent((matches: ThreadSearchMatch[]) => nearestMatch(matches, rowOf))
  const read = useEffectEvent(search)

  useEffect(() => {
    if (!words) return
    let live = true
    const run = async () => {
      const matches: ThreadSearchMatch[] = []
      let cursor: string | null = null
      let started = false
      const start = (match: ThreadSearchMatch | undefined) => {
        started = true
        startAt(match, Boolean(wantedRef.current?.linked && match?.id === wantedRef.current.id))
        wantedRef.current = null
      }
      try {
        do {
          const page: Awaited<ReturnType<ThreadSearch>> = await read(words, cursor)
          if (!live) return
          matches.push(...page.matches)
          cursor = page.cursor
          const ordered = inThreadOrder(matches)
          setFound({ query: words, matches: ordered, done: !cursor, failed: false })
          if (started) continue
          const wanted = wantedRef.current?.id
          const match = wanted ? ordered.find(({ id }) => id === wanted) : nearest(ordered)
          if (match) start(match)
        } while (cursor && matches.length < MAX_MATCHES)
        if (!started) start(nearest(inThreadOrder(matches)))
      } catch {
        if (live) setFound({ query: words, matches: inThreadOrder(matches), done: true, failed: matches.length === 0 })
      }
    }
    const timer = window.setTimeout(() => void run(), wantedRef.current ? 0 : SEARCH_AFTER_MS)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [words])

  useEffect(() => {
    returnTo.current = document.activeElement
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.select()
    return () => {
      if (returnTo.current instanceof HTMLElement && returnTo.current.isConnected) returnTo.current.focus({ preventScroll: true })
    }
  }, [inputRef])

  const shown = words && found?.query === words ? found : null
  const matches = useMemo(() => shown?.matches ?? [], [shown])
  const index = at ? matches.findIndex(({ key }) => key === at.key) : -1
  const currentId = index >= 0 ? at!.id : null

  // Rows come and go as the reader scrolls, and a reply can still be streaming, so matches are marked again on change.
  const paint = useEffectEvent(() => paintFind(words, currentId ? rowOf(currentId) : null))
  useEffect(() => {
    let frame = 0
    const later = () => { frame ||= window.requestAnimationFrame(() => { frame = 0; paint() }) }
    later()
    const observer = new MutationObserver(later)
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
      clearFind()
    }
  }, [currentId, words])

  const open = useEffectEvent((id: string) => onOpenResult(id))
  const row = useEffectEvent((id: string) => rowOf(id))
  useEffect(() => {
    if (!currentId) return
    return settleOnWords({ rowOf: () => row(currentId), query: words, onMissing: request?.id === currentId ? () => open(currentId) : undefined })
  }, [currentId, request, words])

  const step = (by: number) => {
    if (matches.length) goTo(matches[(Math.max(index, 0) + by + matches.length) % matches.length])
  }

  let count = ''
  if (words && shown?.failed) count = 'Couldn’t search'
  else if (shown && matches.length) count = `${index + 1 || 1} of ${matches.length}${shown.done ? '' : '+'}`
  else if (shown?.done) count = 'No matches'

  return (
    <div role="search" aria-label="Find in thread" className="find-bar floating-glass"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <Search size={15} strokeWidth={1.75} aria-hidden className="shrink-0 text-(--muted-light)" />
      <Input
        ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find in thread" placeholder="Find in thread"
        autoComplete="off" spellCheck={false}
        className="h-9 min-w-0 flex-1 border-0 bg-transparent px-[9px] text-[13px] shadow-none focus-visible:ring-0 max-md:text-base dark:bg-transparent"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }}
      />
      <output className="shrink-0 pr-1.5 text-xs whitespace-nowrap text-(--muted) tabular-nums">{count}</output>
      <FindButton label="Previous match" disabled={matches.length < 2} onClick={() => step(-1)}><ChevronUp size={15} strokeWidth={1.75} /></FindButton>
      <FindButton label="Next match" disabled={matches.length < 2} onClick={() => step(1)}><ChevronDown size={15} strokeWidth={1.75} /></FindButton>
      <FindButton label="Close" onClick={onClose}><X size={15} strokeWidth={1.75} /></FindButton>
    </div>
  )
}

function FindButton({ label, ...props }: { label: string; disabled?: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <Button variant="ghost" size="icon" type="button" aria-label={label} title={label} data-segment="" className="find-bar-button" {...props} />
  )
}
