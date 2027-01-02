'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { useBeginThreadSwitch } from '@/components/desktop/ThreadSwitchBoundary'
import { useMutation } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { useLocalThreadOwner, useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { useThreadDesktop } from '@/components/desktop/DesktopProvider'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { newPrivateThreadId } from '@/shared/agents/private-threads'
import { threadWorkErrorText } from '@/shared/agents/thread-work'

/**
 * Where a thread runs, This computer or Cloud. Before its first message, switching swaps the empty thread for an empty
 * thread of the other kind with the same agent. After it, the thread moves and continues there
 * (`moveStartedToComputer` here, `useLocalThreadSync().moveToCloud` the other way).
 */
export function usePrivateThreadSwitch(workspaceId: string | null | undefined, draft: string | { current: string }) {
  const bridge = useLocalThreadsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const begin = useBeginThreadSwitch()
  const createSynced = useMutation(api.agents.threads.create)
  const setWork = useMutation(api.agents.threadWork.set)
  const discardSynced = useMutation(api.agents.threads.discardEmpty)
  const markMoved = useMutation(api.agents.threadMoves.moveToComputer)
  const startCopy = useMutation(api.agents.localThreadCopies.start)
  const setFilesFolder = useMutation(api.agents.localThreadCopies.setFilesFolder)
  const desktop = useThreadDesktop()
  const canMove = Boolean(desktop?.info.capabilities.includes('threadMoves'))
  const [switching, setSwitching] = useState(false)
  // Read through a ref so the callbacks stay stable while a switch runs.
  const busy = useRef(false)

  const start = useCallback((source: string) => {
    const finish = begin(typeof draft === 'string' ? draft : draft.current)
    const path = window.location.pathname
    return (target?: string) => {
      const url = new URL(window.location.href)
      if (!target || url.pathname !== path || url.searchParams.get('id') !== source) {
        finish()
        return
      }
      // Next observes a query-only history change without reloading the app route.
      url.searchParams.set('id', target)
      finish(target)
      window.history.replaceState(null, '', url.href)
    }
  }, [begin, draft])

  /** A new cloud thread runs on this computer instead. */
  const makePrivate = useCallback(async (args: { agentId: string; conversationId: string; folder: string | null }) => {
    if (!bridge || !owner || !workspaceId || busy.current) return
    busy.current = true
    setSwitching(true)
    const open = start(args.conversationId)
    const threadId = newPrivateThreadId()
    const undo = () => void bridge.call('localThreads.delete', { owner, threadId }).catch(() => undefined)
    let created = false
    try {
      // Here first, so a computer that can't start one leaves the cloud thread alone.
      await bridge.call('localThreads.create', { owner, threadId, agentId: args.agentId, folder: args.folder })
      created = true
      // The server discards the cloud thread only if nothing was said in it, so an existing thread whose messages
      // haven't loaded yet stays where it is instead of being deleted.
      const discarded = await discardSynced({ workspaceId, agentId: args.agentId, conversationId: args.conversationId as Id<'conversations'> })
      if (!discarded) undo()
      open(discarded ? threadId : undefined)
    } catch (error) {
      open()
      if (created) undo()
      // Before the thread exists, the desktop app says what went wrong, such as an app that needs reinstalling.
      toast.error(threadWorkErrorText(error, (!created && error instanceof Error && error.message) || 'Couldn’t start a thread on this computer.'))
    } finally {
      busy.current = false
      setSwitching(false)
    }
  }, [bridge, discardSynced, start, owner, workspaceId])

  const createCloud = useCallback(async (agentId: string) => {
    if (!workspaceId) return null
    const thread = await createSynced({ workspaceId, agentId })
    const conversationId = thread.conversationId as Id<'conversations'>
    // Saved on purpose, so the desktop app doesn't move it back to this computer. Without it, stay on this thread.
    await setWork({ workspaceId, agentId, conversationId, work: { computer: { kind: 'cloud' }, folders: [] } })
      .catch((error: unknown) => {
        void discardSynced({ workspaceId, agentId, conversationId }).catch(() => undefined)
        throw error
      })
    return thread
  }, [createSynced, discardSynced, setWork, workspaceId])

  /** Started threads sync their history first. Empty ones only need a saved cloud choice. */
  const moveToCloud = useCallback(async (
    args: { agentId: string; threadId: string },
    moveStarted?: () => Promise<{ conversationId: string } | null>,
  ) => {
    if (!bridge || !owner || !workspaceId || busy.current) return
    busy.current = true
    setSwitching(true)
    const open = start(args.threadId)
    try {
      const thread = moveStarted ? await moveStarted() : await createCloud(args.agentId)
      if (!thread) return open()
      open(thread.conversationId)
      void bridge.call('localThreads.delete', { owner, threadId: args.threadId }).catch(() => undefined)
    } catch (error) {
      open()
      toast.error(threadWorkErrorText(error, 'Couldn’t start a cloud thread.'))
    } finally {
      busy.current = false
      setSwitching(false)
    }
  }, [bridge, createCloud, start, owner, workspaceId])

  /**
   * A started cloud thread continues on this computer (internal/develop/private-threads.md, "Moving a thread"): its
   * Files folder is copied down, the desktop app reads what was said for the agent here, the cloud thread stops taking
   * turns, and Sync turns on so the thread can still be read on other devices.
   */
  const moveStartedToComputer = useCallback(async (args: {
    agentId: string
    conversationId: string
    title: string
    filesFolder: { fileId: string; name: string } | null
    environmentId: string | null
    computerName: string | null
  }) => {
    if (!bridge || !owner || !workspaceId || busy.current) return
    if (!canMove) {
      toast.error('Update Overlay to move a thread to this computer.')
      return
    }
    busy.current = true
    setSwitching(true)
    const threadId = newPrivateThreadId()
    const open = start(args.conversationId)
    let created = false
    try {
      let copied: Awaited<ReturnType<typeof overlayAppClient.agentEnvironments.copyFromFiles>> | null = null
      if (args.filesFolder && args.environmentId) {
        copied = await overlayAppClient.agentEnvironments.copyFromFiles(workspaceId, args.environmentId, { folderId: args.filesFolder.fileId })
      }
      await bridge.call('localThreads.create', {
        owner, threadId, agentId: args.agentId, folder: copied?.path ?? null, continues: args.conversationId,
      })
      created = true
      const conversationId = args.conversationId as Id<'conversations'>
      await markMoved({
        workspaceId, conversationId,
        ...(args.environmentId ? { environmentId: args.environmentId } : {}),
        ...(args.computerName ? { computerName: args.computerName } : {}),
      })
      // Sync is on by default after a move; the person can turn it off in the thread.
      try {
        const copyId = await startCopy({
          workspaceId, agentId: args.agentId, localThreadId: threadId, title: args.title,
          ...(args.environmentId ? { environmentId: args.environmentId } : {}),
          folderMode: copied ? 'folder' : 'thread',
          ...(copied ? { folderName: copied.name } : {}),
          continuesConversationId: conversationId,
        })
        if (copied) await setFilesFolder({ workspaceId, copyId, filesFolderId: copied.folderId, manifest: JSON.stringify(copied.manifest) })
      } catch (error) {
        toast(threadWorkErrorText(error, 'Moved. Sync didn’t turn on; you can turn it on in the thread.'))
      }
      open(threadId)
    } catch (error) {
      open()
      if (created) void bridge.call('localThreads.delete', { owner, threadId }).catch(() => undefined)
      toast.error(threadWorkErrorText(error, 'Couldn’t move this thread to this computer.'))
    } finally {
      busy.current = false
      setSwitching(false)
    }
  }, [bridge, canMove, markMoved, start, owner, setFilesFolder, startCopy, workspaceId])

  const available = Boolean(bridge && owner)
  return useMemo(() => ({ available, switching, makePrivate, moveToCloud, moveStartedToComputer }),
    [available, makePrivate, moveStartedToComputer, moveToCloud, switching])
}
