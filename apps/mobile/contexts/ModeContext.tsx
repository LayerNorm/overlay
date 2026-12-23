import React, { createContext, use, useCallback, useEffect, useMemo, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Haptics from 'expo-haptics'
import { DEFAULT_PANEL_SCOPE, parsePanelScope } from '../../../src/shared/workspaces/panel-scope'
import { useWorkspace } from './WorkspaceContext'
import { useNativeDataReady } from './ConvexAuthProvider'
import { api, mutateConvex } from '../services/convexClient'
import { setCurrentMode, setWorkspaceModeAvailable } from '../services/modeState'
import { useLiveResource } from '../hooks/useLiveResource'
import { tierHasWorkspaceScope } from '../../../src/shared/billing/billing-pricing'

/**
 * Workspace or Personal: one switch for the whole app, as on the web
 * (`internal/develop/workspace-and-personal.md`). Workspace is the default; the
 * choice is remembered on this device for each workspace.
 */
export type AppMode = 'personal' | 'workspace'

type ModeContextValue = {
  mode: AppMode
  setMode: (mode: AppMode) => void
  /** Workspace mode needs the Teams plan, so without it there is nothing to switch and the control is hidden. */
  canSwitch: boolean
}

const ModeContext = createContext<ModeContextValue>({ mode: DEFAULT_PANEL_SCOPE, setMode: () => undefined, canSwitch: true })

const chiefsEnsured = new Set<string>()

const storageKey = (workspaceId: string) => `overlay:panel-scope:${workspaceId}`
/** Whether the workspace had Workspace mode last time, so the switch doesn't appear and vanish while its plan loads. */
const availableKey = (workspaceId: string) => `overlay:workspace-mode:${workspaceId}`

export const MODE_OPTIONS: ReadonlyArray<{ value: AppMode; label: string; icon: 'building.2' | 'person' }> = [
  { value: 'workspace', label: 'Workspace', icon: 'building.2' },
  { value: 'personal', label: 'Personal', icon: 'person' },
]

export function modeIcon(mode: AppMode): 'building.2' | 'person' {
  return mode === 'personal' ? 'person' : 'building.2'
}

export function ModeProvider({ children }: { children: React.ReactNode }) {
  const { activeWorkspaceId } = useWorkspace()
  const [state, setState] = useState<{ workspaceId: string | null; mode: AppMode; hadSwitch: boolean }>({
    workspaceId: null,
    mode: DEFAULT_PANEL_SCOPE,
    hadSwitch: true,
  })

  useEffect(() => {
    if (!activeWorkspaceId) return
    let cancelled = false
    Promise.all([storageKey(activeWorkspaceId), availableKey(activeWorkspaceId)].map((key) =>
      AsyncStorage.getItem(key).catch(() => null),
    )).then(([stored, available]) => {
      if (!cancelled) setState({
        workspaceId: activeWorkspaceId,
        mode: parsePanelScope(stored) ?? DEFAULT_PANEL_SCOPE,
        hadSwitch: available !== 'no',
      })
    })
    return () => {
      cancelled = true
    }
  }, [activeWorkspaceId])

  const ready = useNativeDataReady()
  const tier = useLiveResource(
    api.billing.planTier.forWorkspace,
    ready && activeWorkspaceId ? { workspaceId: activeWorkspaceId } : null,
    activeWorkspaceId,
  ).data
  // The remembered choice is kept for when the workspace moves to Teams.
  const loaded = state.workspaceId === activeWorkspaceId
  const canSwitch = tier == null ? !loaded || state.hadSwitch : tierHasWorkspaceScope(tier)
  const remembered = loaded ? state.mode : DEFAULT_PANEL_SCOPE
  const mode: AppMode = canSwitch ? remembered : 'personal'
  setCurrentMode(mode)
  setWorkspaceModeAvailable(tier == null ? null : canSwitch)
  useEffect(() => {
    if (tier == null || !activeWorkspaceId) return
    AsyncStorage.setItem(availableKey(activeWorkspaceId), tierHasWorkspaceScope(tier) ? 'yes' : 'no').catch(() => undefined)
  }, [activeWorkspaceId, tier])

  // Every member gets the workspace's Overlay agent and their own personal chief as soon as the workspace opens,
  // once the backend has accepted the sign-in (as on the web).
  useEffect(() => {
    if (!activeWorkspaceId || !ready) return
    const key = `${activeWorkspaceId}:personal`
    if (chiefsEnsured.has(key)) return
    chiefsEnsured.add(key)
    mutateConvex(api.agents.directory.ensureChiefs, { workspaceId: activeWorkspaceId, includePersonal: true }).catch(
      () => chiefsEnsured.delete(key),
    )
  }, [activeWorkspaceId, ready])

  const setMode = useCallback(
    (next: AppMode) => {
      if (!activeWorkspaceId) return
      void Haptics.selectionAsync().catch(() => undefined)
      setState((current) => ({ ...current, workspaceId: activeWorkspaceId, mode: next }))
      AsyncStorage.setItem(storageKey(activeWorkspaceId), next).catch(() => undefined)
    },
    [activeWorkspaceId],
  )

  const value = useMemo(() => ({ mode, setMode, canSwitch }), [canSwitch, mode, setMode])
  return <ModeContext value={value}>{children}</ModeContext>
}

export function useMode(): ModeContextValue {
  return use(ModeContext)
}
