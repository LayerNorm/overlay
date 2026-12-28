'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePaginatedQuery, useQuery } from 'convex/react'
import { isComputerChatSource, type ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'
import { api } from '../../../../convex/_generated/api'
import { useLocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useLocalChatsBridge, useLocalImports, type ImportedChatRow } from './useImports'

const newestFirst = (a: ImportedChatRow, b: ImportedChatRow) => b.updatedAt - a.updatedAt

/**
 * Imported chats from files and this computer in one list, last used first. While older saved chats remain unloaded,
 * chats on this computer older than the loaded ones wait too, so rows never jump in above the reader.
 */
export function useImportedList(workspaceId: string, source: ImportedChatSource | null, pageSize = 100) {
  const local = useLocalImports(workspaceId)
  const savedOnly = source === null || !isComputerChatSource(source)
  const { results, status, loadMore } = usePaginatedQuery(api.chat.importedChats.list,
    savedOnly ? { workspaceId, ...(source ? { source } : {}) } : 'skip', { initialNumItems: pageSize })
  const loading = local === null || (savedOnly && status === 'LoadingFirstPage')
  const hasMore = savedOnly && (status === 'CanLoadMore' || status === 'LoadingMore')
  const rows = useMemo(() => {
    const saved: ImportedChatRow[] = savedOnly ? results.map(({ chatId, ...chat }) => ({ ...chat, id: chatId })) : []
    const oldest = hasMore ? saved.at(-1)?.updatedAt ?? Infinity : -Infinity
    const here = (local ?? []).filter(chat => (!source || chat.source === source) && chat.updatedAt >= oldest)
    return [...saved, ...here].sort(newestFirst)
  }, [hasMore, local, results, savedOnly, source])
  return { rows, loading, hasMore, loadingMore: status === 'LoadingMore', loadMore: () => loadMore(pageSize) }
}

/** The words the person typed, once they pause. */
function useSettled(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [ms, value])
  return settled
}

/** Imported chats whose title, folder or text has the words; null while searching or with no words. */
export function useImportedSearch(workspaceId: string, words: string, source: ImportedChatSource | null): ImportedChatRow[] | null {
  const wanted = useSettled(words.trim())
  const bridge = useLocalChatsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const local = useLocalImports(workspaceId)
  const savedOnly = source === null || !isComputerChatSource(source)
  const saved = useQuery(api.chat.importedChats.search, wanted && savedOnly ? { workspaceId, query: wanted, ...(source ? { source } : {}) } : 'skip')
  const [here, setHere] = useState<{ words: string; ids: ReadonlySet<string> } | null>(null)
  useEffect(() => {
    if (!bridge || !owner || !wanted) return
    let live = true
    bridge.call('localChats.search', { owner, words: wanted }).catch(() => ({ ids: [] as string[] }))
      .then(({ ids }) => { if (live) setHere({ words: wanted, ids: new Set(ids) }) })
    return () => { live = false }
  }, [bridge, owner, wanted])
  return useMemo(() => {
    if (!wanted || wanted !== words.trim() || (savedOnly && saved === undefined) || (bridge && here?.words !== wanted)) return null
    return [
      ...(savedOnly ? saved ?? [] : []).map(({ chatId, ...chat }): ImportedChatRow => ({ ...chat, id: chatId })),
      ...(local ?? []).filter(chat => here?.ids.has(chat.id) && (!source || chat.source === source)),
    ].sort(newestFirst)
  }, [bridge, here, local, saved, savedOnly, source, wanted, words])
}
