'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useConvex, useMutation } from 'convex/react'
import type { DesktopBridge, Handshake } from '@overlay/desktop-bridge'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { agentAllowsLocalComputer } from '@/shared/agents/tool-groups'
import { isLocalAgentThreadId, newPrivateThreadId } from '@/shared/agents/private-threads'
import { api } from '../../../convex/_generated/api'
import { loadDesktopBridgeContract } from './desktop-bridge-loader'
import { useLocalThreadMarks } from './useLocalThreadMarks'
import { useLocalThreadOwner, type LocalThreadOwner } from './useLocalThreads'

type Thread = { conversationId: string; title: string }

/** Opening the same agent twice at once must not start two threads. */
const opening = new Map<string, Promise<Thread | null>>()

export function runsLocalThreads(info: Pick<Handshake, 'capabilities'> | undefined): boolean {
  return Boolean(info?.capabilities.includes('localThreads') && info.capabilities.includes('localComputer'))
}

/** Read from the window itself: an agent can open before the desktop app's provider has finished its handshake. */
async function localThreadsBridge(): Promise<{ bridge: DesktopBridge; info: Handshake } | null> {
  const bridge = (await loadDesktopBridgeContract())?.getDesktopBridge()
  const info = bridge ? await bridge.handshake() : null
  return bridge && info && runsLocalThreads(info) ? { bridge, info } : null
}

/** The agent's newest thread on this computer that isn't archived. */
async function newestThread({ bridge, info }: { bridge: DesktopBridge; info: Handshake }, owner: LocalThreadOwner, agentId: string, archived: Record<string, number>): Promise<Thread | null> {
  const paged = info.capabilities.includes('localThreadPages')
  let after: string | undefined
  do {
    const page = await bridge.call('localThreads.list', { owner, ...(paged ? { page: after ? { after } : {} } : {}) })
    const thread = page.threads.find((item) => item.agentId === agentId && isLocalAgentThreadId(item.id) && !archived[item.id])
    if (thread) return { conversationId: thread.id, title: thread.title }
    after = paged && 'next' in page ? page.next ?? undefined : undefined
  } while (after)
  return null
}

/**
 * Opens an agent on this computer in a Free workspace, which has no cloud threads: its newest thread here, or a new
 * one. Null everywhere else (a browser, a paid plan, an agent without Local computer), where the caller opens the
 * cloud thread as usual.
 */
export function useLocalAgentEntry(workspaceId: string | null | undefined) {
  const convex = useConvex()
  const owner = useLocalThreadOwner(workspaceId)
  const discardEmpty = useMutation(api.agents.threads.discardEmpty)
  const [archived] = useLocalThreadMarks('archived', workspaceId ?? null)
  // Read when an agent opens, so archiving a thread doesn't reopen anything.
  const archivedRef = useRef(archived)
  useEffect(() => { archivedRef.current = archived }, [archived])
  const open = useCallback(async (owner: LocalThreadOwner, agent: WorkspaceAgentDirectoryItem): Promise<Thread | null> => {
    const desktop = await localThreadsBridge().catch(() => null)
    if (!desktop) return null
    const scope = { workspaceId: owner.workspaceId, agentId: agent.id }
    if (await convex.query(api.billing.planTier.forWorkspace, { workspaceId: owner.workspaceId }) !== 'free') return null
    const newest = await newestThread(desktop, owner, agent.id, archivedRef.current)
    if (newest) return newest
    const threadId = newPrivateThreadId()
    await desktop.bridge.call('localThreads.create', { owner, threadId, agentId: agent.id, folder: null })
    // Every agent starts with an empty cloud thread, which Free can't use. The server keeps it if anything is in it.
    void convex.query(api.agents.threads.bundle, scope).then((bundle) => {
      const [only, ...others] = bundle?.threads ?? []
      if (only?.isMain && !others.length) return discardEmpty({ ...scope, conversationId: only.conversationId })
    }).catch(() => undefined)
    return { conversationId: threadId, title: 'New thread' }
  }, [convex, discardEmpty])
  return useCallback(async (agent: WorkspaceAgentDirectoryItem): Promise<Thread | null> => {
    if (!owner || !agentAllowsLocalComputer(agent)) return null
    const key = JSON.stringify([owner.userId, owner.workspaceId, agent.id])
    const current = opening.get(key) ?? open(owner, agent).finally(() => opening.delete(key))
    opening.set(key, current)
    return await current
  }, [open, owner])
}
