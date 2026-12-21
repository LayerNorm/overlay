import { useCallback, useEffect, useRef } from 'react'
import { resolveWorkspaceSurface } from '@/shared/workspaces/routing'

type Router = { push(href: string): void; replace(href: string): void }

/**
 * Leaves a screen that covers the page (setup) for another page, usually Agents, and makes sure it gets there. Revealing the page mounts
 * `WorkspaceScopedContentBoundary`, which rewrites the page's address to its canonical form. While the move to Agents
 * is still pending, that address is the old page's, so the rewrite cancels the move. Effects run child first, so this
 * one runs after the rewrite, and again when the address changes, until Agents is open. `revealed` must change when
 * the page is revealed.
 */
export function useLeaveToAgents(router: Router, pathname: string | null, revealed: unknown) {
  const pending = useRef<string | null>(null)
  useEffect(() => {
    if (!pending.current) return
    if (resolveWorkspaceSurface(pathname ?? '') === resolveWorkspaceSurface(new URL(pending.current, 'https://workspace.invalid').pathname)) pending.current = null
    else router.replace(pending.current)
  }, [pathname, revealed, router])
  return useCallback((href: string) => {
    pending.current = href
    router.push(href)
  }, [router])
}
