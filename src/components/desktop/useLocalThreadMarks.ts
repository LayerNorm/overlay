'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { isPrivateThreadId } from '@/shared/agents/private-threads'
import { useLocalThreadOwner } from './useLocalThreads'

const changed = 'overlay:local-thread-marks'
function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    window.removeEventListener(changed, refresh)
    window.removeEventListener('storage', refresh)
  }
}

function readMarks(raw: string | null): Record<string, number> {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(raw ?? '{}') as Record<string, number>)
      .filter(([id, time]) => isPrivateThreadId(id) && Number.isFinite(time) && time > 0))
  } catch {
    return {}
  }
}

/**
 * Which local threads are archived, pinned or marked unread, and since when. These are view preferences on this
 * device: only ids and times are kept, never titles or messages.
 */
export function useLocalThreadMarks(kind: 'archived' | 'pinned' | 'unread', workspaceId: string | null) {
  const owner = useLocalThreadOwner(workspaceId)
  const key = owner && `overlay:${kind}-threads:` + JSON.stringify([owner.userId, owner.workspaceId])
  const raw = useSyncExternalStore(subscribe, () => {
    try { return key && window.localStorage.getItem(key) } catch { return null }
  }, () => null)
  const marks = useMemo(() => readMarks(raw), [raw])
  const setMark = useCallback((id: string, on: boolean) => {
    if (!key || !isPrivateThreadId(id)) throw new Error('No local thread owner')
    const next = readMarks(window.localStorage.getItem(key))
    if (on === id in next) return
    if (on) next[id] = Date.now()
    else delete next[id]
    window.localStorage.setItem(key, JSON.stringify(next))
    window.dispatchEvent(new Event(changed))
  }, [key])
  return [marks, setMark] as const
}
