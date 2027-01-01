'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import { useConvex } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../../../convex/_generated/api'
import { useLocalThreadDirectory } from '@/components/desktop/useLocalThreadArchive'
import { useLocalThreadOwner, useLocalThreadPages } from '@/components/desktop/useLocalThreads'
import { isLocalAutomationThreadId, isLocalChatId } from '@/shared/agents/private-threads'
import { answers, type SearchResult } from './global-search'

const SEARCH_AFTER_MS = 150
/** Pages of messages one search reads. Each is small, and a search for words said everywhere stops here. */
const MAX_PAGES = { mine: 8, shared: 12 } as const
/** The newest threads on this computer whose text is searched. */
const LOCAL_THREADS = 40

type Match = FunctionReturnType<typeof api.search.text.messages>['matches'][number]
type Thread = FunctionReturnType<typeof api.search.text.threads>[number]
type Texts = { key: string; results: SearchResult[]; done: boolean }

const placeOf = (row: Omit<Thread, 'lastModified'>): SearchResult => ({
  kind: row.kind === 'thread' ? 'thread' : 'chat', id: row.conversationId, title: row.title || 'Untitled',
  detail: row.agentName, agentId: row.agentId, scope: row.scope, room: row.kind === 'room',
})

/** A thread on a computer, under its agent, or a chat there. */
const localPlace = ({ conversationId: id, title, agentId }: { conversationId: string; title: string; agentId: string }) =>
  isLocalChatId(id) ? { kind: 'chat' as const, id, title } : { kind: 'thread' as const, id, title, agentId }

const fromMatch = (match: Match): SearchResult => ({
  ...placeOf(match), at: match.createdAt,
  // A personal chat opens at a turn, everything else at a message.
  passages: [{ id: match.kind === 'chat' ? match.turnId : match.messageId, author: match.role === 'user' ? undefined : match.agentName, text: match.excerpt, at: match.createdAt }],
})

/**
 * What is said in threads, chats and files, and threads by title. Results arrive in parts, so the first show at once.
 * Every part is optional: one that fails, or that the server doesn't have yet, leaves the rest.
 */
export function useTextSearch({ open, workspaceId, query }: { open: boolean; workspaceId: string | null; query: string }) {
  const convex = useConvex()
  const bridge = useLocalThreadPages()
  const owner = useLocalThreadOwner(workspaceId)
  const { threads } = useLocalThreadDirectory(open ? workspaceId : null)
  const localThreads = threads.filter((thread) => !thread.archivedAt && !isLocalAutomationThreadId(thread.conversationId)
    && (thread.started || !isLocalChatId(thread.conversationId)))
  const [found, setFound] = useState<Texts | null>(null)
  const [recent, setRecent] = useState<{ workspaceId: string; results: SearchResult[] } | null>(null)
  const words = query.trim()
  const key = JSON.stringify([workspaceId, words])

  useEffect(() => {
    if (!open || !workspaceId) return
    let live = true
    convex.query(api.search.text.recent, { workspaceId }).then((rows) => {
      if (live) setRecent({ workspaceId, results: rows.map(row => ({ ...placeOf(row), at: row.lastModified })) })
    }, () => undefined)
    return () => { live = false }
  }, [convex, open, workspaceId])

  const searchLocal = useEffectEvent(async (add: (results: SearchResult[]) => void, live: () => boolean) => {
    if (!bridge || !owner) return
    for (const thread of localThreads.slice(0, LOCAL_THREADS)) {
      if (!live()) return
      const { results } = await bridge.call('localThreads.search', { owner, threadId: thread.conversationId, words }).catch(() => ({ results: [] }))
      add(results.length ? [{
        ...localPlace(thread), detail: 'This computer', at: thread.lastModified,
        passages: results.map(({ messageId, excerpt }) => ({ id: messageId, text: excerpt })),
      }] : [])
    }
  })

  useEffect(() => {
    if (!open || !workspaceId || !words) return
    let live = true
    const add = (results: SearchResult[]) => {
      if (live) setFound(current => ({ key, done: false, results: current?.key === key ? [...current.results, ...results] : results }))
    }
    const readMessages = async (source: 'mine' | 'shared') => {
      let cursor: string | null = null
      for (let page = 0; page < MAX_PAGES[source] && live; page += 1) {
        const result: FunctionReturnType<typeof api.search.text.messages> = await convex.query(api.search.text.messages, { workspaceId, query: words, source, cursor })
        add(result.matches.map(fromMatch))
        cursor = result.cursor
        if (!cursor) return
      }
    }
    const timer = window.setTimeout(() => {
      void Promise.allSettled([
        convex.query(api.search.text.threads, { workspaceId, query: words })
          .then(rows => add(rows.map(row => ({ ...placeOf(row), at: row.lastModified })))),
        convex.query(api.search.text.files, { workspaceId, query: words }).then(rows => add(rows.map(file => ({
          kind: 'file', id: file.id, title: file.name || 'Untitled', note: file.kind === 'note', scope: file.scope, at: file.updatedAt,
          passages: [{ text: file.excerpt }],
        })))),
        readMessages('mine'), readMessages('shared'), searchLocal(add, () => live),
      ]).then(() => {
        if (live) setFound(current => current?.key === key ? { ...current, done: true } : { key, results: [], done: true })
      })
    }, SEARCH_AFTER_MS)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [convex, key, open, words, workspaceId])

  const local: SearchResult[] = localThreads.map(thread => ({
    ...localPlace(thread), detail: 'Runs on a computer', at: thread.lastModified,
  }))
  const shown = found?.key === key ? found : null
  return {
    results: words ? [...shown?.results ?? [], ...local.filter(thread => answers(thread, words))] : [],
    searching: Boolean(words) && !shown?.done,
    recent: recent?.workspaceId === workspaceId ? [...recent.results, ...local] : [],
  }
}
