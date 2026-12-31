import { useMemo } from 'react'
import type { FunctionReturnType } from 'convex/server'
import { effectiveAgentEnvironmentStatus } from '../../../src/shared/agents/environment-status'
import { groupComputers, type ComputerGroup } from '../../../src/shared/agents/your-computers'
import { useAppSession } from '../contexts/AppSessionContext'
import { useAuth } from '../contexts/AuthContext'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { api } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'
import { useNow } from './useNow'

export type OwnComputerRow = NonNullable<FunctionReturnType<typeof api.agents.environmentsBrowse.list>>[number]
export type OwnComputer = ComputerGroup<OwnComputerRow>

/** The person's own computers and browsers, one entry each (internal/develop/local-computer.md). `null` while loading. */
export function useYourComputers() {
  const { user } = useAuth()
  const ready = useNativeDataReady()
  const { capabilities } = useAppSession()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const now = useNow()
  const rows = useLiveResource(api.agents.environmentsBrowse.list, ready && capabilities.computers && workspaceId ? { workspaceId } : null)
  const groups = useMemo(() => rows.data === undefined ? null : groupComputers((rows.data ?? [])
    .filter((row) => row.approvedByUserId === user?.id && row.revokedAt === undefined && row.status !== 'revoked' && row.status !== 'pending')
    .map((row) => ({ ...row, status: effectiveAgentEnvironmentStatus(row, now) as OwnComputerRow['status'] }))), [now, rows.data, user?.id])
  return { workspaceId, now, computers: groups?.computers ?? null, browsers: groups?.browsers ?? null, error: rows.error, retry: rows.retry }
}

/** The workspace's cloud computers, live. */
export function useCloudComputers() {
  const ready = useNativeDataReady()
  const { capabilities } = useAppSession()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const rows = useLiveResource(api.computers.browse.list, ready && capabilities.computers && workspaceId ? { workspaceId } : null)
  return { workspaceId, computers: rows.data ?? null, loading: rows.loading, error: rows.error, retry: rows.retry }
}
