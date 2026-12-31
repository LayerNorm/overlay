import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { AccountWorkspaceInvitation, WorkspaceSummary } from '@overlay/workspace-contracts'
import { useAuth } from './AuthContext'
import { useAppSession } from './AppSessionContext'
import { useNativeDataReady } from './ConvexAuthProvider'
import { setRequestWorkspaceId } from '../services/appApi'
import {
  activateWorkspace,
  applyWorkspaceLocally,
  fetchWorkspaces,
  subscribeWorkspaces,
  isPersonalWorkspace,
  loadPersistedWorkspaceId,
} from '../services/workspaceService'

type WorkspaceContextValue = {
  workspaces: WorkspaceSummary[]
  /** Workspaces that asked this person to join. */
  invitations: AccountWorkspaceInvitation[]
  /** Effective workspace id scopes requests via x-overlay-workspace-id. */
  activeWorkspaceId: string | null
  activeWorkspace: WorkspaceSummary | null
  /** Native membership reads are required even for single-workspace accounts. */
  workspacesEnabled: boolean
  isLoading: boolean
  isSwitching: boolean
  error: string | null
  switchWorkspace: (workspaceId: string) => Promise<void>
  /** Creates an organization workspace and makes it active (matches web create). */
  refresh: () => Promise<void>
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined)

function resolveActiveWorkspaceId(
  workspaces: WorkspaceSummary[],
  serverActiveId: string,
): string | null {
  if (serverActiveId && workspaces.some((w) => w.id === serverActiveId)) {
    return serverActiveId
  }
  const personal = workspaces.find(isPersonalWorkspace)
  return personal?.id ?? workspaces[0]?.id ?? null
}

export function WorkspaceProvider({
  children,
}: {
  children: React.ReactNode
}): React.ReactElement {
  const { isAuthenticated, isLoading: authLoading } = useAuth()
  const nativeReady = useNativeDataReady()
  const { isLoading: sessionLoading, isInitialized, isRefreshing: sessionRefreshing, bootstrapWorkspaceId, error: bootstrapError, refresh: refreshSession } = useAppSession()
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [invitations, setInvitations] = useState<AccountWorkspaceInvitation[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSwitching, setIsSwitching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const workspacesEnabled = true
  const reloadedFor = useRef<string | null>(null)

  const applyActiveWorkspace = useCallback((workspaceId: string | null) => {
    setActiveWorkspaceId(workspaceId)
    applyWorkspaceLocally(workspaceId)
  }, [])

  const refresh = useCallback(async () => {
    if (!isAuthenticated || !workspacesEnabled || !nativeReady) {
      return
    }
    if (!isInitialized) {
      await refreshSession({ forceRefresh: true })
      return
    }
    setIsLoading(true)
    setError(null)
    try {
      const { workspaces: list, activeWorkspaceId: serverActiveId } = await fetchWorkspaces()
      setWorkspaces(list)
      applyActiveWorkspace(resolveActiveWorkspaceId(list, serverActiveId))
    } catch (nextError) {
      // A failing workspaces endpoint must not break the app — degrade to
      // personal-scope behavior (no header) and surface nothing blocking.
      setError(nextError instanceof Error ? nextError.message : 'Failed to load workspaces')
    } finally {
      setIsLoading(false)
    }
  }, [applyActiveWorkspace, isAuthenticated, workspacesEnabled, nativeReady, isInitialized, refreshSession])

  useEffect(() => {
    if (!nativeReady || !workspacesEnabled || !isInitialized) return
    return subscribeWorkspaces(({ workspaces: list, activeWorkspaceId: serverActiveId, invitations: received }) => {
      setWorkspaces(list)
      setInvitations(received)
      setIsLoading(false)
      setError(null)
      applyActiveWorkspace(resolveActiveWorkspaceId(list, serverActiveId))
    })
  }, [nativeReady, workspacesEnabled, applyActiveWorkspace, isInitialized])

  // Warm-start: apply the persisted selection so requests issued before the
  // workspaces fetch completes still carry the right scope. Skipped once the
  // server-resolved value has landed so a slow read can't clobber it.
  useEffect(() => {
    if (!isAuthenticated) {
      return
    }
    let cancelled = false
    void loadPersistedWorkspaceId().then((persisted) => {
      if (cancelled || !persisted) {
        return
      }
      setActiveWorkspaceId((current) => {
        if (current) {
          return current
        }
        setRequestWorkspaceId(persisted)
        return persisted
      })
    })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  useEffect(() => {
    if (authLoading) {
      return
    }
    if (!isAuthenticated) {
      setWorkspaces([])
      setInvitations([])
      setIsLoading(true)
      setActiveWorkspaceId(null)
      setError(null)
      applyWorkspaceLocally(null)
      return
    }
    if (sessionLoading || !isInitialized) {
      return
    }
    if (!workspacesEnabled) {
      setWorkspaces([])
      applyActiveWorkspace(null)
      return
    }
    void refresh()
  }, [
    applyActiveWorkspace,
    authLoading,
    isAuthenticated,
    refresh,
    sessionLoading,
    isInitialized,
    workspacesEnabled,
  ])

  // The active workspace can change without a switch here: creating one, joining one, or switching on the web.
  // Whenever it differs from the workspace the plan and models were loaded for, load them again, so a new Teams
  // workspace never keeps the free plan's locked models.
  useEffect(() => {
    if (!isAuthenticated || !isInitialized || isSwitching || sessionRefreshing || !activeWorkspaceId) return
    if (activeWorkspaceId === bootstrapWorkspaceId || reloadedFor.current === activeWorkspaceId) return
    reloadedFor.current = activeWorkspaceId
    void refreshSession({ forceRefresh: true })
  }, [activeWorkspaceId, bootstrapWorkspaceId, isAuthenticated, isInitialized, isSwitching, sessionRefreshing, refreshSession])

  const switchWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaceId === activeWorkspaceId) {
        return
      }
      setIsSwitching(true)
      setError(null)
      const previous = activeWorkspaceId
      try {
        await activateWorkspace(workspaceId)
        applyActiveWorkspace(workspaceId)
        // Plans, models and settings belong to the workspace: load them for the new one before the switch finishes.
        await refreshSession({ forceRefresh: true })
      } catch (nextError) {
        applyActiveWorkspace(previous)
        setError(nextError instanceof Error ? nextError.message : 'Failed to switch workspace')
        throw nextError
      } finally {
        setIsSwitching(false)
      }
    },
    [activeWorkspaceId, applyActiveWorkspace, refreshSession],
  )

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      workspaces,
      invitations,
      activeWorkspaceId,
      activeWorkspace: workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
      workspacesEnabled,
      isLoading: isLoading && !bootstrapError,
      isSwitching,
      error: error ?? bootstrapError,
      switchWorkspace,
      refresh,
    }),
    [
      workspaces,
      invitations,
      activeWorkspaceId,
      workspacesEnabled,
      isLoading,
      isSwitching,
      error,
      bootstrapError,
      switchWorkspace,
      refresh,
    ],
  )

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext)

  if (!context) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider')
  }

  return context
}
