'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useConvex, useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { projectActivePublicStreams } from '@/shared/chat/public-stream-projection'
import { MAX_PAGE_MESSAGES, transcriptPageMessages } from '@/shared/chat/transcript-limits'
import type { MessagePosition, PageEdge } from '@/shared/chat/message-position'
import { useLivePublicStreams } from './useLivePublicStreams'
import { restoredPageSize, type TranscriptCacheEntry } from '@/shared/chat/transcript-cache'
import { NO_THREAD_SEARCH, type ThreadSearch } from './thread-search'
import { NO_TIMELINE_PAGING, useTimelinePaging } from './timeline-paging'
import { useMessageWindow } from './useMessageWindow'
import {
  transcriptCache,
  useTranscriptCacheKey,
  type PersonalCachedRow,
  type PersonalCachedSummary,
} from './transcript-cache-client'

function transcriptStatus(canRead: boolean, canQuery: boolean, id: string | null, summaryReady: boolean,
  summaryInScope: boolean, loading: boolean): 'disabled' | 'loading' | 'ready' | 'unavailable' {
  if (!canRead) return 'disabled'
  if (!canQuery) return 'loading'
  if (!id) return 'ready'
  if (!summaryReady) return 'loading'
  if (!summaryInScope) return 'unavailable'
  return loading ? 'loading' : 'ready'
}

/** Whether a route id could be a Convex document id; anything else is treated as not found without a query. */
export function isConvexIdShape(id: string): boolean {
  return /^[0-9a-z]{20,40}$/.test(id)
}

const turnIdOf = (row: PersonalCachedRow) => row.message.turnId
const NO_TURN = async () => false
const NO_ROWS = async () => []
/** What a chat the viewer can't read shows. */
const NOTHING = {
  conversationId: null, rows: [], paging: NO_TIMELINE_PAGING, openTurn: NO_TURN, readAll: NO_ROWS, search: NO_THREAD_SEARCH,
}

/** Read once per conversation visit: later write-backs must not change the page size mid-visit. */
function useCachedPersonalTranscript(conversationId: string | null, workspaceId: string | null) {
  const cacheKey = useTranscriptCacheKey(conversationId ? { kind: 'personal', conversationId } : null, workspaceId)
  const cached = useMemo(
    () => cacheKey ? transcriptCache.get<PersonalCachedRow, PersonalCachedSummary>(cacheKey) : null,
    [cacheKey],
  )
  return { cacheKey, cached }
}

/**
 * Remembers a conversation's live rows when the reader leaves and, on a revisit,
 * returns the remembered rows until the live summary and first page answer.
 * The snapshot is display-only; a conversation found unavailable is forgotten.
 */
function usePersonalTranscriptMemory({
  cacheKey, cached, conversationId, selectedSummary, summaryInScope, scopedRows, liveSettled, exhausted,
}: {
  cacheKey: string | null
  cached: TranscriptCacheEntry<PersonalCachedRow, PersonalCachedSummary> | null
  conversationId: string | null
  selectedSummary: PersonalCachedSummary | null | undefined
  summaryInScope: boolean
  scopedRows: PersonalCachedRow[]
  liveSettled: boolean
  exhausted: boolean
}) {
  const knownUnavailable = selectedSummary === null || Boolean(selectedSummary && !summaryInScope)
  const cachedRows = useMemo(() => cached?.items.filter(row => row.message.conversationId === conversationId) ?? [],
    [cached, conversationId])
  const snapshotRef = useRef<{ key: string; rows: PersonalCachedRow[]; summary: PersonalCachedSummary; isDone: boolean } | null>(null)
  useEffect(() => {
    if (!cacheKey) return
    if (knownUnavailable) {
      transcriptCache.evict(cacheKey)
      snapshotRef.current = null
      return
    }
    if (!liveSettled || !selectedSummary) return
    snapshotRef.current = { key: cacheKey, rows: scopedRows, summary: selectedSummary, isDone: exhausted }
  }, [cacheKey, exhausted, knownUnavailable, liveSettled, scopedRows, selectedSummary])
  // Write back when the reader leaves, not on every streamed update.
  useEffect(() => () => {
    const snapshot = snapshotRef.current
    snapshotRef.current = null
    if (!snapshot || snapshot.key !== cacheKey) return
    transcriptCache.put(snapshot.key, { items: snapshot.rows, summary: snapshot.summary, isDone: snapshot.isDone, source: 'live' })
  }, [cacheKey])
  if (!cached || liveSettled || knownUnavailable) return null
  return {
    summary: selectedSummary ?? cached.summary,
    transcript: {
      conversationId,
      rows: cachedRows,
      status: 'ready' as const,
      restored: true,
      paging: { ...NO_TIMELINE_PAGING, hasOlder: !cached.isDone },
      openTurn: NO_TURN,
      readAll: NO_ROWS,
      search: NO_THREAD_SEARCH,
    },
  }
}

/** Reads of one chat that aren't live: where a turn is, the whole chat for an export, and search. */
function usePersonalReads(
  args: { workspaceId: string; conversationId: Id<'conversations'> } | null,
  openAround: (position: MessagePosition) => void,
) {
  const client = useConvex()
  const openTurn = useCallback(async (turnId: string) => {
    const place = args && await client.query(api.chat.personal.messagePlace, { ...args, turnId })
    if (!place) return false
    openAround(place)
    return true
  }, [args, client, openAround])
  const readAll = useCallback(async () => {
    const all: PersonalCachedRow[] = []
    let oldest: PageEdge | undefined
    for (;;) {
      if (!args) throw new Error('This chat is not open.')
      const page = await client.query(api.chat.personal.messagePage, {
        ...args, direction: 'newer', limit: MAX_PAGE_MESSAGES, ...(oldest ? { oldest } : {}),
      })
      all.push(...page.messages.toReversed())
      const newest = page.positions[0]
      if (page.complete) return all
      if (!newest) throw new Error('A page of this chat is missing.')
      oldest = { ...newest, inclusive: false }
    }
  }, [args, client])
  const search = useCallback<ThreadSearch>(async (query, cursor) => {
    if (!args) return { matches: [], cursor: null }
    const page = await client.query(api.chat.personal.search, { ...args, query, cursor })
    return { cursor: page.cursor, matches: page.matches.map(match => ({
      id: match.turnId, key: match.messageId, author: match.role === 'user' ? 'You' : 'Overlay',
      excerpt: match.excerpt, createdAt: match.createdAt,
    })) }
  }, [args, client])
  return { openTurn, readAll, search }
}

/**
 * One personal conversation's summary, saved messages and live reply text, for any
 * surface that shows it: the chat route and a note's assistant panel both read here.
 */
export function usePersonalConversationTranscript({ workspaceId, conversationId, canQuery, canRead }: {
  workspaceId: string | null
  conversationId: string | null
  canQuery: boolean
  canRead: boolean
}) {
  // A malformed `?id=` would fail the query's id validator and take the chat provider down; treat it as not found.
  const wellFormed = conversationId !== null && isConvexIdShape(conversationId)
  const readable = canQuery && canRead && wellFormed
  const queriedSummary = useQuery(api.chat.personal.getSummary,
    readable ? { workspaceId: workspaceId!, conversationId: conversationId as Id<'conversations'> } : 'skip')
  const selectedSummary = canQuery && canRead && conversationId !== null && !wellFormed ? null : queriedSummary
  const summaryInScope = Boolean(selectedSummary && selectedSummary._id === conversationId
    && selectedSummary.workspaceId === workspaceId)
  const canReadMessages = canQuery && canRead && summaryInScope
  const settings = useQuery(api.platform.uiSettings.mine, canQuery && canRead ? {} : 'skip')
  const { cacheKey, cached } = useCachedPersonalTranscript(readable ? conversationId : null, workspaceId)
  // Reads alongside the summary: a chat the viewer can't open returns no messages.
  const args = useMemo(() => readable
    ? { workspaceId: workspaceId!, conversationId: conversationId as Id<'conversations'> } : null,
  [conversationId, readable, workspaceId])
  const pageSize = transcriptPageMessages('ai')
  const messages = useMessageWindow({
    query: api.chat.personal.messagePage,
    args,
    threadKey: `${workspaceId ?? ''}:${conversationId ?? ''}`,
    pageSize,
    firstLimit: restoredPageSize(cached, pageSize),
  })
  const { rows: loadedRows, liveCount, openAround } = messages
  const paging = useTimelinePaging(messages, turnIdOf)
  const { openTurn, readAll, search } = usePersonalReads(args, openAround)
  const generatingMessageIds = loadedRows.map(row => row.message)
    .filter(row => row.message.conversationId === conversationId && row.message.status === 'generating')
    .slice(0, 50).map(row => row.message._id)
  // Only subscribe while something is generating: idle chats never depend on the stream query.
  const activeStreams = useLivePublicStreams({
    // Wait for the settings, so a chat opened mid-reply does not switch from whole to incremental reads.
    scope: canReadMessages && settings !== undefined ? { workspaceId: workspaceId!, conversationId: conversationId! } : null,
    messageIds: generatingMessageIds,
    incremental: settings?.livePublicStreamRevision === 'incremental-v1',
    fullQuery: api.chat.personal.activePublicStreams,
    updatesQuery: api.chat.personal.activePublicStreamUpdates,
  })
  const scopedRows = useMemo(
    () => loadedRows.map(row => row.message).filter(row => row.message.conversationId === conversationId),
    [conversationId, loadedRows],
  )
  const projectedMessages = useMemo(
    () => projectActivePublicStreams(scopedRows.map(row => row.message), activeStreams),
    [activeStreams, scopedRows],
  )
  const rows = useMemo(
    () => scopedRows.map((row, index) => ({ ...row, message: projectedMessages[index]! })),
    [projectedMessages, scopedRows],
  )
  const restored = usePersonalTranscriptMemory({
    cacheKey, cached, conversationId, selectedSummary, summaryInScope,
    // Only the newest run: what is being read beyond a gap isn't where a chat opens.
    scopedRows: messages.gap ? scopedRows.slice(0, liveCount) : scopedRows,
    liveSettled: canReadMessages && !messages.loadingFirst,
    exhausted: !messages.gap && !messages.hasOlder,
  })
  if (restored) return { selectedSummary: restored.summary, transcript: restored.transcript }

  return {
    selectedSummary,
    transcript: {
      ...(canReadMessages ? { conversationId, rows, paging, openTurn, readAll, search } : NOTHING),
      restored: false,
      status: transcriptStatus(canRead, canQuery, conversationId, selectedSummary !== undefined,
        summaryInScope, messages.loadingFirst),
    },
  }
}
