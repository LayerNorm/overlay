'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useConvexAuth, useQuery } from 'convex/react'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { needsYouKey, type NeedsYouItem } from '@/shared/attention/needs-you'
import { api } from '../../../convex/_generated/api'

const NO_ITEMS: NeedsYouItem[] = []
const storageKey = (workspaceId: string) => `overlay:needs-you:closed:${workspaceId}`

function readClosed(workspaceId: string | null): string[] {
  if (!workspaceId) return []
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey(workspaceId)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
  } catch {
    return []
  }
}

function writeClosed(workspaceId: string, keys: string[]): void {
  try {
    window.localStorage.setItem(storageKey(workspaceId), JSON.stringify(keys))
  } catch {
    // Blocked storage only means a closed card comes back after a reload.
  }
}

export type NeedsYou = {
  workspaceId: string | null
  /** Everything waiting on the person, oldest first. */
  items: NeedsYouItem[]
  /** What the card shows: everything except what the person closed for later. */
  open: NeedsYouItem[]
  ready: boolean
  /** Closes a card for later; it stays in the count until it is answered. */
  close(item: NeedsYouItem): void
  /** Shows every card again. */
  reopenAll(): void
}

/**
 * What waits on the signed-in person in the active workspace, live. Closing a card is remembered per workspace in
 * this browser (every Overlay window shares it), so the floating desktop card and the app agree.
 */
export function useNeedsYou(): NeedsYou {
  const { activeWorkspaceId, status } = useWorkspace()
  const { isAuthenticated, isLoading } = useConvexAuth()
  const workspaceId = status === 'ready' && isAuthenticated && !isLoading ? activeWorkspaceId : null
  const result = useQuery(api.collaboration.needsYou.list, workspaceId ? { workspaceId } : 'skip')
  const items = (result as NeedsYouItem[] | null | undefined) ?? NO_ITEMS
  const [closed, setClosed] = useState<{ workspaceId: string | null; keys: string[] }>(() => ({ workspaceId, keys: readClosed(workspaceId) }))
  if (closed.workspaceId !== workspaceId) setClosed({ workspaceId, keys: readClosed(workspaceId) })

  useEffect(() => {
    if (!workspaceId) return
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey(workspaceId)) setClosed({ workspaceId, keys: readClosed(workspaceId) })
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [workspaceId])

  // Forget closed cards that were answered, so the list never grows.
  useEffect(() => {
    if (!workspaceId || result === undefined || result === null) return
    const live = new Set(items.map(needsYouKey))
    const kept = closed.keys.filter(key => live.has(key))
    if (kept.length !== closed.keys.length) writeClosed(workspaceId, kept)
  }, [closed.keys, items, result, workspaceId])

  const close = useCallback((item: NeedsYouItem) => {
    if (!workspaceId) return
    const keys = [...new Set([...readClosed(workspaceId), needsYouKey(item)])]
    writeClosed(workspaceId, keys)
    setClosed({ workspaceId, keys })
  }, [workspaceId])

  const reopenAll = useCallback(() => {
    if (!workspaceId) return
    writeClosed(workspaceId, [])
    setClosed({ workspaceId, keys: [] })
  }, [workspaceId])

  const open = useMemo(() => {
    const hidden = new Set(closed.keys)
    return items.filter(item => !hidden.has(needsYouKey(item)))
  }, [closed.keys, items])

  return { workspaceId, items, open, ready: result !== undefined, close, reopenAll }
}
