'use client'

import { useMemo } from 'react'
import { useConvexAuth, useQueries } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../../../convex/_generated/api'
import { useLocalThreadList } from './useLocalThreads'
import { useLocalThreadMarks } from './useLocalThreadMarks'

export function useLocalThreadArchive(workspaceId: string | null) {
  const [archived, setArchived] = useLocalThreadMarks('archived', workspaceId)
  return { archived, setArchived }
}

export function useLocalThreadDirectory(workspaceId: string | null) {
  const localThreads = useLocalThreadList(workspaceId)
  const { archived, setArchived } = useLocalThreadArchive(workspaceId)
  const [pinned, setPinned] = useLocalThreadMarks('pinned', workspaceId)
  const [unread, setUnread] = useLocalThreadMarks('unread', workspaceId)
  const { isAuthenticated, isLoading } = useConvexAuth()
  const queries = useMemo((): Parameters<typeof useQueries>[0] => workspaceId && isAuthenticated && !isLoading
    ? { copies: { query: api.agents.localThreadCopies.list, args: { workspaceId } } }
    : {}, [isAuthenticated, isLoading, workspaceId])
  const result = useQueries(queries).copies as FunctionReturnType<typeof api.agents.localThreadCopies.list> | Error | undefined
  // The desktop copy wins, even if its synced snapshot has an older title.
  const threads = useMemo(() => {
    const copies = result instanceof Error ? undefined : result
    const here = localThreads.threads ?? []
    const hereIds = new Set(here.map(thread => thread.id))
    const synced = new Set(copies?.map(copy => copy.localThreadId))
    return [
      ...here.map(thread => ({
        agentId: thread.agentId, conversationId: thread.id, title: thread.title, lastModified: thread.updatedAt,
        createdAt: thread.createdAt, started: Boolean(thread.model || thread.continues), isMain: false, synced: copies && synced.has(thread.id), archivedAt: archived[thread.id], pinnedAt: pinned[thread.id],
      })),
      ...(copies ?? []).filter(copy => !hereIds.has(copy.localThreadId)).map(copy => ({
        agentId: copy.agentId, conversationId: copy.localThreadId, title: copy.title, lastModified: copy.updatedAt,
        createdAt: copy.updatedAt, started: true, isMain: false, synced: true, archivedAt: archived[copy.localThreadId], pinnedAt: pinned[copy.localThreadId],
      })),
    ]
  }, [archived, localThreads.threads, pinned, result])
  const active = useMemo(() => ({
    ...localThreads, threads: localThreads.threads?.filter(thread => !archived[thread.id]) ?? null, unread,
  }), [archived, localThreads, unread])
  return { threads, active, setArchived, setPinned, setUnread, copiesUnavailable: result instanceof Error }
}
