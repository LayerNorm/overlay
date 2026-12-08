'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useMutation } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { useLocalThreadOwner, useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { newPrivateThreadId } from '@/shared/agents/private-threads'
import { threadWorkErrorText } from '@/shared/agents/thread-work'

/**
 * Where a thread runs, This computer or Cloud, is chosen before its first message. Switching swaps the empty thread for
 * an empty thread of the other kind with the same agent, removing the one left behind only if nothing has been said in
 * it. A folder on this computer stays with a thread on this computer only.
 */
export function usePrivateThreadSwitch(workspaceId: string | null | undefined) {
  const bridge = useLocalThreadsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const createSynced = useMutation(api.agents.threads.create)
  const setWork = useMutation(api.agents.threadWork.set)
  const discardSynced = useMutation(api.agents.threads.discardEmpty)
  const [switching, setSwitching] = useState(false)
  // Read through a ref so the callbacks stay stable while a switch runs.
  const busy = useRef(false)

  const open = useCallback((conversationId: string) => {
    const params = new URLSearchParams(search?.toString() ?? '')
    params.set('id', conversationId)
    router.replace(`${pathname}?${params.toString()}`)
  }, [pathname, router, search])

  /** A new cloud thread runs on this computer instead. */
  const makePrivate = useCallback(async (args: { agentId: string; conversationId: string; folder: string | null }) => {
    if (!bridge || !owner || !workspaceId || busy.current) return
    busy.current = true
    setSwitching(true)
    try {
      // The server discards the cloud thread only if nothing was said in it, so an existing thread whose messages
      // haven't loaded yet stays where it is instead of being deleted.
      const discarded = await discardSynced({ workspaceId, agentId: args.agentId, conversationId: args.conversationId as Id<'conversations'> })
      if (!discarded) return
      const threadId = newPrivateThreadId()
      await bridge.call('localThreads.create', { owner, threadId, agentId: args.agentId, folder: args.folder })
      open(threadId)
    } catch (error) {
      toast.error(threadWorkErrorText(error, 'Couldn’t start a thread on this computer.'))
    } finally {
      busy.current = false
      setSwitching(false)
    }
  }, [bridge, discardSynced, open, owner, workspaceId])

  /** A new thread on this computer runs in the cloud instead. */
  const moveToCloud = useCallback(async (args: { agentId: string; threadId: string }) => {
    if (!bridge || !owner || !workspaceId || busy.current) return
    busy.current = true
    setSwitching(true)
    try {
      const thread = await createSynced({ workspaceId, agentId: args.agentId })
      const conversationId = thread.conversationId as Id<'conversations'>
      // Saved on purpose, so the desktop app doesn't move it back to this computer. Without it, stay on this thread.
      await setWork({ workspaceId, agentId: args.agentId, conversationId, work: { computer: { kind: 'cloud' }, folders: [] } })
        .catch((error: unknown) => {
          void discardSynced({ workspaceId, agentId: args.agentId, conversationId }).catch(() => undefined)
          throw error
        })
      open(thread.conversationId)
      void bridge.call('localThreads.delete', { owner, threadId: args.threadId }).catch(() => undefined)
    } catch (error) {
      toast.error(threadWorkErrorText(error, 'Couldn’t start a cloud thread.'))
    } finally {
      busy.current = false
      setSwitching(false)
    }
  }, [bridge, createSynced, discardSynced, open, owner, setWork, workspaceId])

  const available = Boolean(bridge && owner)
  return useMemo(() => ({ available, switching, makePrivate, moveToCloud }), [available, makePrivate, moveToCloud, switching])
}
