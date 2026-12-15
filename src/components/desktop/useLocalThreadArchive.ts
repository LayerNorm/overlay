'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useConvexAuth, useQueries } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../../../convex/_generated/api'
import { isPrivateThreadId } from '@/shared/agents/private-threads'
import { useLocalThreadList, useLocalThreadOwner } from './useLocalThreads'

const changed = 'overlay:local-thread-archive'
function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    window.removeEventListener(changed, refresh)
    window.removeEventListener('storage', refresh)
  }
}

function readArchive(raw: string | null): Record<string, number> {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(raw ?? '{}') as Record<string, number>)
      .filter(([id, time]) => isPrivateThreadId(id) && Number.isFinite(time) && time > 0))
  } catch {
    return {}
  }
}

// A local archive is a view preference on this device. Never copy titles or messages into browser storage.
export function useLocalThreadArchive(workspaceId: string | null) {
  const owner = useLocalThreadOwner(workspaceId)
  const key = owner && 'overlay:archived-threads:' + JSON.stringify([owner.userId, owner.workspaceId])
  const raw = useSyncExternalStore(subscribe, () => {
    try { return key && window.localStorage.getItem(key) } catch { return null }
  }, () => null)
  const archived = useMemo(() => readArchive(raw), [raw])
  const setArchived = useCallback((id: string, archive: boolean) => {
    if (!key || !isPrivateThreadId(id)) throw new Error('No local thread owner')
    const next = readArchive(window.localStorage.getItem(key))
    if (archive) next[id] = Date.now()
    else delete next[id]
    window.localStorage.setItem(key, JSON.stringify(next))
    window.dispatchEvent(new Event(changed))
  }, [key])
  return { archived, setArchived }
}

export function useLocalThreadDirectory(workspaceId: string | null) {
  const localThreads = useLocalThreadList(workspaceId)
  const { archived, setArchived } = useLocalThreadArchive(workspaceId)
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
        createdAt: thread.createdAt, isMain: false, synced: copies && synced.has(thread.id), archivedAt: archived[thread.id],
      })),
      ...(copies ?? []).filter(copy => !hereIds.has(copy.localThreadId)).map(copy => ({
        agentId: copy.agentId, conversationId: copy.localThreadId, title: copy.title, lastModified: copy.updatedAt,
        createdAt: copy.updatedAt, isMain: false, synced: true, archivedAt: archived[copy.localThreadId],
      })),
    ]
  }, [archived, localThreads.threads, result])
  const active = useMemo(() => ({
    ...localThreads, threads: localThreads.threads?.filter(thread => !archived[thread.id]) ?? null,
  }), [archived, localThreads])
  return { threads, active, setArchived, copiesUnavailable: result instanceof Error }
}
