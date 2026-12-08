'use client'

import { useCallback } from 'react'
import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import type { FunctionArgs } from 'convex/server'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'

/** An app in a list: everything but its HTML. */
export interface AppSummary {
  _id: string
  userId: string
  workspaceId?: string
  scope?: 'personal' | 'workspace'
  archivedAt?: number
  archivedFromScope?: 'personal' | 'workspace'
  name: string
  description: string
  origin?: 'user' | 'agent'
  version?: number
  size: number
  createdAt: number
  updatedAt: number
  canEdit: boolean
}

function useAppsWorkspace(): string | null {
  const { activeWorkspaceId, status } = useWorkspace()
  const { isAuthenticated, isLoading } = useConvexAuth()
  return status === 'ready' && activeWorkspaceId && isAuthenticated && !isLoading ? activeWorkspaceId : null
}

/** The apps of a view, live: undefined while loading, null without access. */
export function useLiveApps(view: PanelScope | undefined): AppSummary[] | null | undefined {
  const workspaceId = useAppsWorkspace()
  return useQuery(api.apps.appsBrowse.list, workspaceId ? { workspaceId, ...(view ? { view } : {}) } : 'skip') as AppSummary[] | null | undefined
}

/** One app with its HTML, live (for the editor). */
export function useLiveApp(appId: string | null) {
  const workspaceId = useAppsWorkspace()
  return useQuery(api.apps.appsBrowse.get, workspaceId && appId ? { workspaceId, appId: appId as Id<'apps'> } : 'skip')
}

export function useAppCommands() {
  const workspaceId = useAppsWorkspace()
  const create = useMutation(api.apps.appsBrowse.create)
  const update = useMutation(api.apps.appsBrowse.update)
  const remove = useMutation(api.apps.appsBrowse.remove)
  const ws = useCallback(() => {
    if (!workspaceId) throw new Error('Apps are not available yet.')
    return workspaceId
  }, [workspaceId])
  return {
    create: useCallback((input: Omit<FunctionArgs<typeof api.apps.appsBrowse.create>, 'workspaceId'>) =>
      create({ ...input, workspaceId: ws() }), [create, ws]),
    update: useCallback((input: Omit<FunctionArgs<typeof api.apps.appsBrowse.update>, 'workspaceId' | 'appId'> & { appId: string }) =>
      update({ ...input, appId: input.appId as Id<'apps'>, workspaceId: ws() }), [update, ws]),
    remove: useCallback((appId: string) => remove({ appId: appId as Id<'apps'>, workspaceId: ws() }), [remove, ws]),
  }
}
