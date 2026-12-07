'use client'

import { useEffect } from 'react'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { SCOPED_WORKSPACE_SURFACES } from '@/shared/workspaces/routing'

interface PrefetchRouter {
  prefetch: (href: string) => void
}

/** The page the Personal/Workspace toggle would open from here, or null when there is no other scope to warm. */
export function otherScopePrefetchHref({
  surface,
  scope,
  activeWorkspaceId,
  workspaceScopeAvailable,
  buildWorkspaceHref,
}: {
  surface: string | null
  scope: PanelScope
  activeWorkspaceId: string | null
  /** False on Free/Personal plans and in solo workspaces, where there is only one scope. */
  workspaceScopeAvailable: boolean
  buildWorkspaceHref: (workspaceId: string, href: string, scope?: PanelScope) => string
}): string | null {
  if (!surface || !activeWorkspaceId || !workspaceScopeAvailable) return null
  if (!SCOPED_WORKSPACE_SURFACES.has(surface)) return null
  const other: PanelScope = scope === 'personal' ? 'workspace' : 'personal'
  const href = buildWorkspaceHref(activeWorkspaceId, `/app/${surface}`, other)
  // Without a workspace handle the builder returns the legacy path unchanged; that path redirects, so skip it.
  return href.startsWith('/app/') ? null : href
}

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  cancelIdleCallback?: (id: number) => void
}

/**
 * Warms the other scope's version of the current page once the browser is idle, so the first Personal/Workspace
 * switch does not wait on a cold server render. Prefetches are deduplicated by the router, so re-running on every
 * route change is cheap; it is skipped on metered connections and when the user asked to save data.
 */
export function usePrefetchOtherScope(router: PrefetchRouter, href: string | null): void {
  useEffect(() => {
    if (!href || typeof window === 'undefined') return
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (connection?.saveData) return
    const win = window as IdleWindow
    let cancelled = false
    const run = () => {
      if (cancelled) return
      try {
        router.prefetch(href)
      } catch {
        // A failed prefetch only means the switch takes the normal path.
      }
    }
    if (win.requestIdleCallback) {
      const id = win.requestIdleCallback(run, { timeout: 2000 })
      return () => {
        cancelled = true
        win.cancelIdleCallback?.(id)
      }
    }
    const timer = window.setTimeout(run, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [href, router])
}
