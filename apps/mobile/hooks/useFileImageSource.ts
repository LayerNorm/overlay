import { useMemo } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { AUTH_BASE_URL } from '../services/appConfig'

/**
 * Where to load a picture from. Overlay's own files need the session; any other address is loaded without it, so a
 * token never leaves for another site.
 */
export function useFileImageSource(url: string | undefined): { uri: string; headers?: Record<string, string> } | undefined {
  const { session } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  const token = session?.accessToken
  return useMemo(() => {
    if (!url) return undefined
    if (/^(data:image\/|file:)/.test(url)) return { uri: url }
    let target: URL
    try {
      target = new URL(url, AUTH_BASE_URL)
    } catch {
      return undefined
    }
    if (target.origin === new URL(AUTH_BASE_URL).origin && target.pathname.startsWith('/api/v1/files/')) {
      return token && activeWorkspaceId
        ? { uri: target.href, headers: { Authorization: `Bearer ${token}`, 'x-overlay-workspace-id': activeWorkspaceId } }
        : undefined
    }
    return target.protocol === 'https:' ? { uri: target.href } : undefined
  }, [activeWorkspaceId, token, url])
}
