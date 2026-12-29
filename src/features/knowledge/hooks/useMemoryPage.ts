'use client'

import { useConvexAuth, usePaginatedQuery, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { usePanelScope } from '@/hooks/use-panel-scope'
import type { MemoryTopic } from '@/shared/knowledge/memory-import'
import { api } from '../../../../convex/_generated/api'
import type { MemoryImport } from './useMemoryImports'

export type MemoryItem = FunctionReturnType<typeof api.knowledge.memoryBrowse.page>['page'][number]
/** Everyone's shared memories and the person's own; only their own; or one member's or agent's. */
export type MemoryOwner = 'all' | 'mine' | (string & {})
export const MEMORY_PAGE = 40

function useReady() {
  const { activeWorkspaceId, status } = useWorkspace()
  const { isAuthenticated } = useConvexAuth()
  return status === 'ready' && isAuthenticated ? activeWorkspaceId : null
}
const ownerArgs = (owner: MemoryOwner) => owner === 'mine' ? { mine: true } : owner === 'all' ? {} : { ownerPrincipalId: owner }

/** How many memories there are, by topic; undefined while loading. */
export function useMemoryCounts(owner: MemoryOwner) {
  const workspaceId = useReady()
  return useQuery(api.knowledge.memoryBrowse.counts, workspaceId ? { workspaceId, ...ownerArgs(owner) } : 'skip')
}

export function useMemoryPage({ owner, topic, search, importId }: {
  owner: MemoryOwner; topic: MemoryTopic | null; search: string; importId: MemoryImport['importId'] | null
}) {
  const workspaceId = useReady()
  return usePaginatedQuery(api.knowledge.memoryBrowse.page, workspaceId ? {
    workspaceId, ...ownerArgs(owner), ...(topic ? { topic } : {}), ...(search ? { search } : {}), ...(importId ? { importId } : {}),
  } : 'skip', { initialNumItems: MEMORY_PAGE })
}

/** The memory a link names (`?memory=`), which may be far down the list. */
export function useLinkedMemory(memoryId: string | null) {
  const workspaceId = useReady()
  return useQuery(api.knowledge.memoryBrowse.one, workspaceId && memoryId ? { workspaceId, memoryId } : 'skip')
}

/** Personal mode shows only the person's own memories. */
export const useDefaultMemoryOwner = (): MemoryOwner => usePanelScope() === 'personal' ? 'mine' : 'all'
