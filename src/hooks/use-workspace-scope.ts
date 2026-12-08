'use client'

import { useEffect, useState } from 'react'
import { useConvex } from 'convex/react'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { tierHasWorkspaceScope, type WorkspacePlanTier } from '@/shared/billing/billing-pricing'
import { api } from '../../convex/_generated/api'

/**
 * The active workspace's plan tier, live. Undefined while loading; null without access. It watches through the client
 * rather than `useQuery`, because many scoped pages render without Convex auth (tests, signed-out shells) and must not
 * throw for it; the query answers null until the person is signed in, then updates.
 */
export function useWorkspacePlanTier(workspaceId?: string | null): WorkspacePlanTier | null | undefined {
  const activeWorkspaceId = useOptionalWorkspace()?.activeWorkspaceId ?? null
  const id = workspaceId === undefined ? activeWorkspaceId : workspaceId
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  const [state, setState] = useState<{ id: string; tier: WorkspacePlanTier | null } | null>(null)
  useEffect(() => {
    if (!convex || !id) return
    const watch = convex.watchQuery(api.billing.planTier.forWorkspace, { workspaceId: id })
    const read = () => {
      let tier: WorkspacePlanTier | null | undefined
      try { tier = watch.localQueryResult() } catch { tier = null }
      if (tier !== undefined) setState({ id, tier })
    }
    read()
    return watch.onUpdate(read)
  }, [convex, id])
  return state && state.id === id ? state.tier : undefined
}

// Whether the active workspace is known to lack the workspace scope, for code outside React (the send path).
let workspaceScopeBlocked = false

/** True only once the active workspace is known to lack the workspace scope (Free or Personal plan). */
export function isWorkspaceScopeBlocked(): boolean {
  return workspaceScopeBlocked
}

/**
 * Whether the active workspace has Workspace mode, members and the workspace scope: Teams, or billing off. False only
 * when the tier is known to lack it; true while it loads or without access, so nothing flickers away and back.
 */
export function useWorkspaceScopeAvailable(workspaceId?: string | null): boolean {
  const tier = useWorkspacePlanTier(workspaceId)
  const available = tier == null || tierHasWorkspaceScope(tier)
  const tracksActive = workspaceId === undefined
  useEffect(() => {
    if (tracksActive && tier !== undefined) workspaceScopeBlocked = !available
  }, [available, tier, tracksActive])
  return available
}
