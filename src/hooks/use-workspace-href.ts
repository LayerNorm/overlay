'use client'

import { useCallback, useMemo } from 'react'
import { usePathname } from 'next/navigation'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { readWorkspaceRouteTarget } from '@/shared/workspaces/routing'
import { buildWorkspaceHrefForContext } from '@/shared/workspaces/workspace-href'
import type { PanelScope } from '@/shared/workspaces/panel-scope'

export { buildWorkspaceHrefForContext } from '@/shared/workspaces/workspace-href'

export type WorkspaceHrefBuilder = (
  workspaceId: string | null,
  href: string,
  scope?: PanelScope,
) => string

/** Build a scoped handle address when known, and retain the immutable-ID route as a safe fallback. */
export function useWorkspaceHref(): WorkspaceHrefBuilder {
  const pathname = usePathname() ?? ''
  const workspace = useOptionalWorkspace()
  const target = useMemo(() => readWorkspaceRouteTarget(pathname), [pathname])
  const currentScope = usePanelScope()
  return useCallback((workspaceId, href, scope) => (
    buildWorkspaceHrefForContext({
      workspaceId,
      href,
      scope,
      target,
      currentScope,
      workspaces: workspace?.workspaces ?? [],
      activeWorkspace: workspace?.activeWorkspace ?? null,
    })
  ), [currentScope, target, workspace?.activeWorkspace, workspace?.workspaces])
}
