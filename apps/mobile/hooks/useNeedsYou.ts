import { useCallback, useEffect, useMemo, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { closeNeedsYouAt, openNeedsYou, type NeedsYouItem } from '../../../src/shared/attention/needs-you'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { api } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'

const NONE: NeedsYouItem[] = []
const storageKey = (workspaceId: string) => `overlay:needs-you:closed:${workspaceId}`

/** What waits on the person in this workspace, live: what blocks an agent first, then finished tasks to check. */
export function useNeedsYou() {
  const ready = useNativeDataReady()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const data = useLiveResource(api.collaboration.needsYou.list, ready && workspaceId ? { workspaceId } : null).data
  const items = (data as NeedsYouItem[] | null | undefined) ?? NONE
  // Everything asked up to this time was set aside with "Answer later"; only something newer brings the bar back.
  const [closed, setClosed] = useState<{ workspaceId: string | null; at: number }>({ workspaceId: null, at: 0 })
  useEffect(() => {
    if (!workspaceId) return
    let active = true
    void AsyncStorage.getItem(storageKey(workspaceId)).catch(() => null).then((stored) => {
      if (active) setClosed({ workspaceId, at: Number(stored) || 0 })
    })
    return () => { active = false }
  }, [workspaceId])
  const at = closed.workspaceId === workspaceId ? closed.at : Infinity
  const open = useMemo(() => openNeedsYou(items, at), [at, items])
  const later = useCallback(() => {
    if (!workspaceId || !Number.isFinite(at)) return
    const next = closeNeedsYouAt(items, at)
    setClosed({ workspaceId, at: next })
    void AsyncStorage.setItem(storageKey(workspaceId), String(next)).catch(() => undefined)
  }, [at, items, workspaceId])
  return { workspaceId, open, later }
}
