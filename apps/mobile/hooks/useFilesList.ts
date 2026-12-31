import { useEffect, useMemo } from 'react'
import type { KnowledgeFile } from '@overlay/app-core'
import { isFolder } from '../lib/fileKinds'
import { api } from '../services/convexClient'
import { useDebouncedValue } from './useDebouncedValue'
import { useLivePages } from './useLivePages'
import { useLiveResource } from './useLiveResource'

const PAGE = 100
/** With this many files there may be more than the first answer holds, so the rest is asked for a page at a time. */
const MANY = 100

const byId = (...lists: ReadonlyArray<readonly KnowledgeFile[] | null | undefined>) => {
  const rows = new Map<string, KnowledgeFile>()
  for (const list of lists) for (const file of list ?? []) if (!rows.has(file._id)) rows.set(file._id, file)
  return [...rows.values()]
}

/**
 * The files of a view, or of one of its folders: the newest at once, the rest as `more` is called. Searching covers all
 * of them, not only the ones already here. `shows` says which rows the page draws, so a page without any brings the next.
 */
export function useFilesList({ workspaceId, view, parentId, query, shows }: {
  workspaceId: string | null
  view: 'personal' | 'workspace'
  parentId: string | null
  query: string
  shows: (file: KnowledgeFile) => boolean
}) {
  const at = workspaceId ? { workspaceId, view } : null
  const newest = useLiveResource(api.files.browse.list, at)
  const folders = useLiveResource(api.files.browse.folders, at)
  const inside = useLiveResource(api.files.browse.children, at && parentId ? { ...at, parentId } : null)
  const cut = parentId ? inside.data?.complete === false : (newest.data?.length ?? 0) >= MANY
  const { pages, canLoadMore, loadMore, loading, failed, done } = useLivePages(api.files.browse.page, at && cut ? { ...at, ...(parentId ? { parentId } : {}) } : null, PAGE)
  const loaded = useMemo((): KnowledgeFile[] => pages.flatMap((page) => page.rows), [pages])
  const words = useDebouncedValue(query.trim(), 250)
  const found = useLiveResource(api.files.browse.search, at && cut && words && query.trim() ? { ...at, query: words, ...(parentId ? { parentId } : {}) } : null)

  const base = parentId ? inside.data?.files : newest.data
  const files = useMemo(() => {
    if (!newest.data || !base) return undefined
    const elsewhere = parentId ? newest.data.filter((file) => file.parentId !== parentId) : []
    return byId(base, loaded, found.data, folders.data, elsewhere)
  }, [newest.data, base, loaded, found.data, folders.data, parentId])

  // The first pages are mostly rows that are already here, and a filter can leave nothing of a page to draw.
  const known = useMemo(() => new Set<string>(base?.map((file) => file._id)), [base])
  const fresh = loaded.filter((file) => !known.has(file._id) && !isFolder(file) && shows(file)).length
  const wanted = pages.length
  useEffect(() => {
    if (canLoadMore && fresh < 20 && wanted < 40) loadMore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoadMore, fresh, wanted])

  return {
    files,
    error: newest.error ?? (parentId ? inside.error : undefined),
    missing: newest.data === null || (parentId !== null && inside.data === null),
    /** Nothing is left to load, so what is here is everything. */
    complete: !cut || done,
    loadingMore: cut && loading,
    /** The rest did not load, so the list stops early. */
    short: cut && failed,
    more: () => { if (canLoadMore) loadMore() },
    retry: () => { newest.retry(); inside.retry(); folders.retry() },
  }
}
