import { useCallback } from 'react'
import { DEFAULT_RESOURCE_SCOPE_POLICY, canCreateInScope, type ResourceKind, type ResourceScope } from '../../../src/shared/workspaces/resource-scope'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { api } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'

export type ExtensionView = 'personal' | 'workspace'

/** The workspace's id once live data can be read, else null. */
export function useLiveWorkspaceId(): string | null {
  const ready = useNativeDataReady()
  const { activeWorkspaceId } = useWorkspace()
  return ready ? activeWorkspaceId : null
}

/**
 * Whether this person may make something in Personal or Workspace, by the workspace's own rules, live. Convex enforces
 * them either way, so while they load nothing is hidden.
 */
export function useCanCreate(): (kind: ResourceKind, scope: ResourceScope) => boolean {
  const { activeWorkspace } = useWorkspace()
  const workspaceId = useLiveWorkspaceId()
  const policy = useLiveResource(api.collaboration.directory.policy, workspaceId ? { workspaceId } : null).data?.policy
  const role = activeWorkspace?.role
  return useCallback((kind, scope) => !role || canCreateInScope(kind, scope, { userId: '', role }, policy ? {
    workspaceExtensionsEditors: policy.workspaceExtensionsEditors === 'admins' ? 'admins' : 'members',
    workspaceContentEditors: policy.workspaceContentEditors === 'admins' ? 'admins' : 'members',
    memberCanMoveScope: policy.memberCanMoveScope !== false,
  } : DEFAULT_RESOURCE_SCOPE_POLICY), [policy, role])
}
