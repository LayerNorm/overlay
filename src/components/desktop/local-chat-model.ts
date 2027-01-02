'use client'

import { useCallback, useSyncExternalStore } from 'react'

/** The model chats on this computer use, one per workspace. Until one is chosen they use the Overlay agent's. */
const chosen = new Map<string, string>()
const listeners = new Set<() => void>()
const keyFor = (workspaceId: string) => `overlay:local-chat-model:${workspaceId}`

function read(workspaceId: string): string | null {
  const key = keyFor(workspaceId)
  const known = chosen.get(key)
  if (known) return known
  try { return localStorage.getItem(key) } catch { return null }
}

export function useLocalChatModel(workspaceId: string): [string | null, (modelId: string) => void] {
  const modelId = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => read(workspaceId),
    () => null,
  )
  const choose = useCallback((next: string) => {
    const key = keyFor(workspaceId)
    chosen.set(key, next)
    try { localStorage.setItem(key, next) } catch { /* Memory is enough in restricted windows. */ }
    listeners.forEach((listener) => listener())
  }, [workspaceId])
  return [modelId, choose]
}
