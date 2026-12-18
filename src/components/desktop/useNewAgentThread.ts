'use client'

import { useCallback, useEffect } from 'react'
import { agentAllowsLocalComputer } from '@/shared/agents/tool-groups'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { useMutation } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { isPrivateThreadId, newPrivateThreadId } from '@/shared/agents/private-threads'
import { useDesktopBridge } from './DesktopProvider'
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

export function useNewAgentThread(workspaceId: string | null | undefined) {
  const desktop = useDesktopBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const cloud = useMutation(api.agents.threads.create)
  return useCallback(async (agent: WorkspaceAgentDirectoryItem) => {
    if (!workspaceId) throw new Error('Workspace not ready')
    const scope = { workspaceId, agentId: agent.id }
    if (!desktop?.info.capabilities.includes('localThreads') || !desktop.info.capabilities.includes('localComputer')) return cloud(scope)
    if (!owner || owner.workspaceId !== scope.workspaceId) throw new Error('Workspace not ready')
    // The directory already carries the grant. Don't load folders or wait on a cloud round trip.
    if (!preferLocal(owner) || !agentAllowsLocalComputer(agent)) return cloud(scope)
    const threadId = newPrivateThreadId()
    await desktop.bridge.call('localThreads.create', { owner, threadId, agentId: scope.agentId, folder: null })
    return { conversationId: threadId, title: 'New thread' }
  }, [desktop, owner, workspaceId, cloud])
}
