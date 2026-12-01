'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { CommandPalette, type CommandPaletteRow } from '@overlay/ui/overlays'
import type { ThreadSearch, ThreadSearchMatch } from '@/components/providers/thread-search'

const SEARCH_AFTER_MS = 200
const MORE_ID = 'more'

type Found = { query: string; matches: ThreadSearchMatch[]; cursor: string | null; failed: boolean }

function when(createdAt: number): string {
  return new Date(createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/**
 * Searches a whole thread, however much of it is loaded, and opens a result where it is. The browser's own find can't
 * see messages that aren't loaded, so Command or Control F opens this instead. Pressing it again while this is open
 * uses the browser's.
 */
export function ThreadSearchDialog({ open, onOpenChange, search, onOpenResult }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  search: ThreadSearch
  onOpenResult: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [loading, setLoading] = useState(false)
  // Only the latest search may show its results.
  const requestRef = useRef(0)
  const words = query.trim()

  const run = useCallback(async (text: string, cursor: string | null) => {
    const request = ++requestRef.current
    setLoading(true)
    try {
      let next = cursor
      const matches: ThreadSearchMatch[] = []
      // Skip pages whose matches were all deleted, so "no results" really means none.
      do {
        const page = await search(text, next)
        if (request !== requestRef.current) return
        matches.push(...page.matches)
        next = page.cursor
      } while (matches.length === 0 && next)
      setFound(current => ({
        query: text, cursor: next, failed: false,
        matches: cursor && current?.query === text ? [...current.matches, ...matches] : matches,
      }))
    } catch {
      if (request !== requestRef.current) return
      setFound(current => cursor && current ? { ...current, failed: true } : { query: text, matches: [], cursor: null, failed: true })
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [search])

  useEffect(() => {
    if (!open || !words) return
    const timer = window.setTimeout(() => void run(words, null), SEARCH_AFTER_MS)
    return () => {
      window.clearTimeout(timer)
      requestRef.current += 1
    }
  }, [open, run, words])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (open || event.defaultPrevented || event.key.toLowerCase() !== 'f' || event.shiftKey || event.altKey
        || !(event.metaKey !== event.ctrlKey) || document.querySelector('[role="dialog"][data-state="open"]')) return
      event.preventDefault()
      onOpenChange(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onOpenChange, open])

  const shown = words && found?.query === words ? found : null
  const rows = useMemo<CommandPaletteRow[]>(() => shown ? [
    ...shown.matches.map((match): CommandPaletteRow => ({
      kind: 'item', id: match.key, label: match.excerpt.replace(/\s+/g, ' ').trim() || 'Attachment',
      description: [match.author, match.createdAt === null ? '' : when(match.createdAt)].filter(Boolean).join(' · '),
      icon: <MessageSquare size={14} strokeWidth={1.75} className="shrink-0 opacity-70" />,
    })),
    ...(shown.cursor ? [{ kind: 'action' as const, id: MORE_ID, label: shown.failed ? 'Couldn’t load more. Try again' : 'Show more results', disabled: loading }] : []),
  ] : [], [loading, shown])

  let emptyState: string | undefined
  if (!words) emptyState = 'Search every message in this thread.'
  else if (shown?.failed && shown.matches.length === 0) emptyState = 'Couldn’t search this thread. Try again.'
  else if (shown && rows.length === 0) emptyState = `No messages match “${words}”.`

  const close = () => {
    onOpenChange(false)
    setQuery('')
    setFound(null)
  }
  return (
    <CommandPalette
      open={open}
      onClose={close}
      query={query}
      onQueryChange={setQuery}
      placeholder="Search this thread…"
      rows={rows}
      loading={Boolean(words) && (loading || !shown)}
      emptyState={emptyState}
      onActivateRow={(row) => {
        if (row.id === MORE_ID) {
          if (shown?.cursor) void run(words, shown.cursor)
          return
        }
        const match = shown?.matches.find(candidate => candidate.key === row.id)
        if (!match) return
        close()
        onOpenResult(match.id)
      }}
    />
  )
}
