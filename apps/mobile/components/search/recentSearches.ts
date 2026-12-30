import { useCallback, useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const LIMIT = 5

/** The last things this person searched for in this workspace, kept on this phone only. */
export function useRecentSearches(userId: string | undefined, workspaceId: string | null) {
  const key = userId && workspaceId ? `overlay_recent_searches:${userId}:${workspaceId}` : null
  const [recent, setRecent] = useState<readonly string[]>([])
  useEffect(() => {
    if (!key) return
    let active = true
    void AsyncStorage.getItem(key).then((value) => {
      const saved: unknown = value ? JSON.parse(value) : []
      if (active && Array.isArray(saved)) setRecent(saved.filter((item) => typeof item === 'string').slice(0, LIMIT))
    }).catch(() => undefined)
    return () => { active = false }
  }, [key])
  const store = useCallback((next: readonly string[]) => {
    setRecent(next)
    if (key) void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined)
  }, [key])
  const remember = useCallback((text: string) => {
    if (text.length < 2) return
    store([text, ...recent.filter((item) => item.toLowerCase() !== text.toLowerCase())].slice(0, LIMIT))
  }, [recent, store])
  return { recent, remember, clear: () => store([]) }
}
