'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useConvexAuth, useQuery } from 'convex/react'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { closeNeedsYouAt, openNeedsYou, type NeedsYouItem } from '@/shared/attention/needs-you'
import { api } from '../../../convex/_generated/api'

const NO_ITEMS: NeedsYouItem[] = []
const storageKey = (workspaceId: string) => `overlay:needs-you:closed:${workspaceId}`

/** Everything asked up to this time was set aside: `Infinity` once the person closed the card for good. */
function readClosedAt(workspaceId: string | null): number {
  if (!workspaceId) return 0
  try {
    const value = Number(window.localStorage.getItem(storageKey(workspaceId)) ?? 0)
    return Number.isNaN(value) ? 0 : value
  } catch {
    return 0
  }
}

function writeClosedAt(workspaceId: string, closedAt: number): void {
  try {
    window.localStorage.setItem(storageKey(workspaceId), String(closedAt))
  } catch {
    // Blocked storage only means a closed card comes back after a reload.
  }
}

export type NeedsYou = {
  workspaceId: string | null
  /** Everything waiting on the person: what blocks an agent first, then the newest reviews. */
  items: NeedsYouItem[]
  /** What the card shows: everything except what the person closed for later. */
  open: NeedsYouItem[]
  ready: boolean
  /** Closed until the person brings it back from Work: nothing new opens it either. */
  hidden: boolean
  /** Sets everything aside for later. It stays in the count, and only something newer opens the card again. */
  close(): void
  /** Closes the card and its count until `reopenAll`. */
  hide(): void
  /** Shows every card again. */
  reopenAll(): void
}

/**
 * What waits on the signed-in person in the active workspace, live. Closing the card is remembered per workspace in
 * this browser (every Overlay window shares it), so the floating desktop card and the app agree.
 */
export function useNeedsYou(): NeedsYou {
  const { activeWorkspaceId, status } = useWorkspace()
  const { isAuthenticated, isLoading } = useConvexAuth()
  const workspaceId = status === 'ready' && isAuthenticated && !isLoading ? activeWorkspaceId : null
  const result = useQuery(api.collaboration.needsYou.list, workspaceId ? { workspaceId } : 'skip')
  const items = (result as NeedsYouItem[] | null | undefined) ?? NO_ITEMS
  const [closed, setClosed] = useState(() => ({ workspaceId, at: readClosedAt(workspaceId) }))
  if (closed.workspaceId !== workspaceId) setClosed({ workspaceId, at: readClosedAt(workspaceId) })

  useEffect(() => {
    if (!workspaceId) return
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey(workspaceId)) setClosed({ workspaceId, at: readClosedAt(workspaceId) })
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [workspaceId])

  const setAside = useCallback((at: number) => {
    if (!workspaceId) return
    writeClosedAt(workspaceId, at)
    setClosed({ workspaceId, at })
  }, [workspaceId])
  const close = useCallback(() => setAside(closeNeedsYouAt(items, closed.at)), [closed.at, items, setAside])
  const hide = useCallback(() => setAside(Infinity), [setAside])
  const reopenAll = useCallback(() => setAside(0), [setAside])
  const open = useMemo(() => openNeedsYou(items, closed.at), [closed.at, items])

  return { workspaceId, items, open, ready: result !== undefined, hidden: closed.at === Infinity, close, hide, reopenAll }
}
