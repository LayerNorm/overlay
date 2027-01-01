'use client'

import { useCallback, useEffect } from 'react'
import { agentAllowsLocalComputer } from '@/shared/agents/tool-groups'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { useMutation } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { isPrivateThreadId, newPrivateThreadId } from '@/shared/agents/private-threads'
import { useWorkspacePlanTier } from '@/hooks/use-workspace-scope'
import { useDesktopBridge } from './DesktopProvider'
import { runsLocalThreads } from './useLocalAgentEntry'
import { useLocalThreadOwner, type LocalThreadOwner } from './useLocalThreads'

// Only remember the place, not the private thread id, folder or sync preference.
const lastPlace = new Map<string, boolean>()
const keyFor = (owner: LocalThreadOwner) => `overlay:thread-local:${JSON.stringify(owner)}`

export function useRememberThreadPlace(workspaceId: string | null, id: string | null) {
  const owner = useLocalThreadOwner(workspaceId)
  const desktop = useDesktopBridge()
  useEffect(() => {
    if (!desktop || !owner || !id) return
    const key = keyFor(owner)
    const local = isPrivateThreadId(id)
    lastPlace.set(key, local)
    try { localStorage.setItem(key, String(local)) } catch { /* Memory is enough in restricted windows. */ }
  }, [desktop, owner, id])
}

function preferLocal(owner: LocalThreadOwner) {
  const key = keyFor(owner)
  if (lastPlace.has(key)) return lastPlace.get(key)
  try { return localStorage.getItem(key) !== 'false' } catch { return true }
}

/** In the desktop app on Free: cloud threads need a paid plan, so agents work on this computer. */
export function useLocalThreadsOnly(workspaceId: string | null | undefined): boolean {
  return useNewWorkPlace(workspaceId) === 'computer'
}

/** Where new work runs: this computer on Free in the desktop app, else the cloud. Null until the plan is known there. */
export function useNewWorkPlace(workspaceId: string | null | undefined): 'computer' | 'cloud' | null {
  const desktop = useDesktopBridge()
  const tier = useWorkspacePlanTier(workspaceId)
  if (!runsLocalThreads(desktop?.info)) return 'cloud'
  return tier === undefined && workspaceId ? null : tier === 'free' ? 'computer' : 'cloud'
}

export function useNewAgentThread(workspaceId: string | null | undefined) {
  const desktop = useDesktopBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const cloud = useMutation(api.agents.threads.create)
  const localOnly = useLocalThreadsOnly(workspaceId)
  return useCallback(async (agent: WorkspaceAgentDirectoryItem) => {
    if (!workspaceId) throw new Error('Workspace not ready')
    const scope = { workspaceId, agentId: agent.id }
    if (!desktop || !runsLocalThreads(desktop.info)) return cloud(scope)
    if (!owner || owner.workspaceId !== scope.workspaceId) throw new Error('Workspace not ready')
    // The directory already carries the grant. Don't load folders or wait on a cloud round trip.
    if (!(localOnly || preferLocal(owner)) || !agentAllowsLocalComputer(agent)) return cloud(scope)
    const threadId = newPrivateThreadId()
    await desktop.bridge.call('localThreads.create', { owner, threadId, agentId: scope.agentId, folder: null })
    return { conversationId: threadId, title: 'New thread' }
  }, [desktop, localOnly, owner, workspaceId, cloud])
}
