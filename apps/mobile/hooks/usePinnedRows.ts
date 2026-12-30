import { useCallback, useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const storageKey = (workspaceId: string) => `overlay_pinned_rows:${workspaceId}`

/** Agents kept at the top of their list on this phone. Chats are pinned in your account. */
export function usePinnedRows(workspaceId: string | null) {
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!workspaceId) return
    let active = true
    void AsyncStorage.getItem(storageKey(workspaceId)).then((value) => {
      const ids: unknown = value ? JSON.parse(value) : []
      if (active) setPinned(new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []))
    }).catch(() => undefined)
    return () => { active = false }
  }, [workspaceId])
  const toggle = useCallback((id: string) => {
    if (!workspaceId) return
    const next = new Set(pinned)
    if (!next.delete(id)) next.add(id)
    setPinned(next)
    void AsyncStorage.setItem(storageKey(workspaceId), JSON.stringify([...next])).catch(() => undefined)
  }, [pinned, workspaceId])
  return { pinned, toggle }
}
