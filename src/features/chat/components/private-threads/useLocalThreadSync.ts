'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConvex, useConvexAuth, useMutation, useQuery } from 'convex/react'
import type { UIMessage } from 'ai'
import { toast } from '@overlay/ui/primitives'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL, localThreadCopyBody } from '@/shared/agents/local-thread-copy'
import { approveThisComputerFolder, folderName } from '@/components/desktop/this-computer'
import { FREE_PLAN_LIMIT_MESSAGES, freePlanLimitCode } from '@/shared/billing/free-plan-limit-errors'
import { threadWorkErrorText } from '@/shared/agents/thread-work'
import type { LocalThread } from './private-thread-types'

/**
 * The Sync switch of a thread on this computer (internal/develop/private-threads.md). The thread keeps running here.
 * With Sync on, its messages are copied to the person's workspace after each turn, so they can read it on any device
 * and continue it in the cloud; with "Thread and folder", its folder is mirrored into Overlay Files too. Turning Sync
 * off deletes the copy.
 */

export type SyncChoice = 'thread' | 'folder'
type Manifest = Record<string, { sha256: string; fileId: string }>

const errorText = (error: unknown, fallback: string) => {
  // Free's sync limit says what to do; the switch stays off because no copy was made.
  const limit = freePlanLimitCode(error)
  if (limit) return FREE_PLAN_LIMIT_MESSAGES[limit]
  return error instanceof Error ? error.message.replace(/^.*ConvexError: /, '').split('\n')[0] || fallback : fallback
}

/** Every message from `fromId` (inclusive) to the end, oldest first; the whole thread without it. */
async function readFrom(
  bridge: DesktopBridge, thread: { owner: LocalThreadOwner; threadId: string }, fromId: string | null,
): Promise<{ messages: UIMessage[]; restarted: boolean }> {
  const read = (page: { before: string } | { after: string } | { around: string } | Record<string, never>) =>
    bridge.call('localThreads.get', { ...thread, page })
  const messages: UIMessage[] = []
  if (fromId) {
    let page = await read({ around: fromId })
    const start = page.messages.findIndex((message) => message.id === fromId)
    // The last copied message is gone (the thread was undone or changed): copy it all again.
    if (start === -1) return { messages: await readFrom(bridge, thread, null).then((all) => all.messages), restarted: true }
    messages.push(...(page.messages.slice(start) as unknown as UIMessage[]))
    while (page.newer) {
      page = await read({ after: page.newer })
      messages.push(...(page.messages as unknown as UIMessage[]))
    }
    return { messages, restarted: false }
  }
  let page = await read({})
  messages.push(...(page.messages as unknown as UIMessage[]))
  while (page.older) {
    page = await read({ before: page.older })
    messages.unshift(...(page.messages as unknown as UIMessage[]))
  }
  return { messages, restarted: true }
}

export function useLocalThreadSync(args: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  thread: LocalThread
  /** This computer's id in Overlay, once it is connected. */
  environmentId: string | null
  /** Sync needs pages: older desktop apps can't read a thread a page at a time. */
  enabled: boolean
}) {
  const { bridge, owner, thread, environmentId, enabled } = args
  const workspaceId = owner.workspaceId
  const { isAuthenticated, isLoading } = useConvexAuth()
  const copy = useQuery(api.agents.localThreadCopies.forThread,
    enabled && isAuthenticated && !isLoading ? { workspaceId, localThreadId: thread.id } : 'skip')
  const start = useMutation(api.agents.localThreadCopies.start)
  const append = useMutation(api.agents.localThreadCopies.append)
  const stop = useMutation(api.agents.localThreadCopies.stop)
  const setFilesFolder = useMutation(api.agents.localThreadCopies.setFilesFolder)
  const moveCopyToCloud = useMutation(api.agents.localThreadCopies.moveToCloud)
  const [changing, setChanging] = useState(false)
  // One upload at a time; a turn that ends during one starts another after it.
  const running = useRef(false)
  const again = useRef(false)
  const latest = useRef({ copy, thread, environmentId })
  useEffect(() => { latest.current = { copy, thread, environmentId } })

  const convex = useConvex()

  /** Copies what is new since the last upload, and mirrors the folder with "Thread and folder". */
  const uploadOnce = useCallback(async (current: NonNullable<typeof copy>) => {
    const { thread: currentThread, environmentId: computer } = latest.current
    const copyId = current.copyId as Id<'localThreadCopies'>
    const { messages, restarted } = await readFrom(bridge, { owner, threadId: currentThread.id }, current.lastMessageId)
    const first = restarted ? 0 : Math.max(0, current.messageCount - 1)
    for (let index = 0; index < messages.length; index += LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL) {
      const batch = messages.slice(index, index + LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL)
      await append({
        workspaceId, copyId, title: currentThread.title,
        messages: batch.map((message, offset) => ({
          position: first + index + offset, messageId: message.id, body: localThreadCopyBody(message as never),
        })),
      })
    }
    if (current.folderMode === 'folder' && currentThread.folder && computer) {
      const mirrored = await overlayAppClient.agentEnvironments.mirrorToFiles(workspaceId, computer, {
        path: currentThread.folder,
        folderId: current.filesFolderId,
        manifest: (current.filesManifest ?? {}) as Manifest,
      })
      await setFilesFolder({ workspaceId, copyId, filesFolderId: mirrored.folderId, manifest: JSON.stringify(mirrored.manifest) })
      if (mirrored.skipped.length) {
        toast(`${mirrored.skipped.length} ${mirrored.skipped.length === 1 ? 'file wasn’t' : 'files weren’t'} uploaded: they are too large, or the folder is over its limit.`)
      }
    }
  }, [append, bridge, owner, setFilesFolder, workspaceId])

  const upload = useCallback(async () => {
    if (running.current) { again.current = true; return }
    running.current = true
    try {
      do {
        again.current = false
        const current = latest.current.copy
        if (!current) return
        await uploadOnce(current)
      } while (again.current)
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t sync this thread. It will try again after the next turn.'))
    } finally {
      running.current = false
    }
  }, [uploadOnce])

  // After each turn, and once when the page opens on a thread that is behind.
  useEffect(() => {
    if (!enabled) return
    return bridge.on('localThreads.turn', (event) => {
      if (event.threadId === thread.id && event.state !== 'running') void upload()
    })
  }, [bridge, enabled, thread.id, upload])
  const synced = Boolean(copy)
  useEffect(() => {
    if (synced) void upload()
  }, [synced, upload])

  const turnOn = useCallback(async (choice: SyncChoice) => {
    setChanging(true)
    try {
      const withFolder = choice === 'folder' && thread.folder && environmentId ? { folder: thread.folder, environmentId } : null
      // The upload reads the folder through this computer's connection, so the person's choice approves it there.
      if (withFolder) await approveThisComputerFolder(overlayAppClient.agentEnvironments, workspaceId, withFolder.environmentId, withFolder.folder)
      await start({
        workspaceId, agentId: thread.agentId, localThreadId: thread.id, title: thread.title,
        ...(environmentId ? { environmentId } : {}),
        folderMode: withFolder ? 'folder' : 'thread',
        ...(thread.folder ? { folderName: folderName(thread.folder) } : {}),
        ...(thread.continues ? { continuesConversationId: thread.continues as Id<'conversations'> } : {}),
      })
      toast('Syncing. You can read this thread on any device.')
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t turn on Sync.'))
    } finally {
      setChanging(false)
    }
  }, [environmentId, start, thread.agentId, thread.continues, thread.folder, thread.id, thread.title, workspaceId])

  const turnOff = useCallback(async () => {
    if (!copy) return
    setChanging(true)
    try {
      await stop({ workspaceId, copyId: copy.copyId as Id<'localThreadCopies'> })
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t turn off Sync.'))
    } finally {
      setChanging(false)
    }
  }, [copy, stop, workspaceId])

  /**
   * Moving the thread to the cloud: Sync turns on (with its folder, when it has one), everything is uploaded now, and
   * the copy becomes the start of a new cloud thread. Returns that thread, or null when it couldn't move.
   */
  const moveToCloud = useCallback(async (): Promise<{ conversationId: string } | null> => {
    setChanging(true)
    running.current = true
    try {
      const withFolder = Boolean(thread.folder && environmentId)
      if (withFolder) await approveThisComputerFolder(overlayAppClient.agentEnvironments, workspaceId, environmentId!, thread.folder!)
      const existing = await convex.query(api.agents.localThreadCopies.forThread, { workspaceId, localThreadId: thread.id })
      if (!existing || (withFolder && existing.folderMode !== 'folder')) {
        await start({
          workspaceId, agentId: thread.agentId, localThreadId: thread.id, title: thread.title,
          ...(environmentId ? { environmentId } : {}),
          folderMode: withFolder ? 'folder' : 'thread',
          ...(thread.folder ? { folderName: folderName(thread.folder) } : {}),
          ...(thread.continues ? { continuesConversationId: thread.continues as Id<'conversations'> } : {}),
        })
      }
      const current = await convex.query(api.agents.localThreadCopies.forThread, { workspaceId, localThreadId: thread.id })
      if (!current) throw new Error('Couldn’t sync this thread.')
      await uploadOnce(current)
      return await moveCopyToCloud({ workspaceId, copyId: current.copyId as Id<'localThreadCopies'>, requireFolder: withFolder })
    } catch (error) {
      toast.error(threadWorkErrorText(error, errorText(error, 'Couldn’t move this thread to the cloud.')))
      return null
    } finally {
      running.current = false
      setChanging(false)
    }
  }, [convex, environmentId, moveCopyToCloud, start, thread.agentId, thread.continues, thread.folder, thread.id, thread.title, uploadOnce, workspaceId])

  return useMemo(() => ({
    /** Null while it is loading. */
    synced: copy === undefined ? null : Boolean(copy),
    folderMode: copy?.folderMode ?? null,
    changing,
    turnOn,
    turnOff,
    moveToCloud,
    /** The cloud thread this one continues, after it moved here. */
    continuesConversationId: copy?.continuesConversationId ?? null,
  }), [changing, copy, moveToCloud, turnOff, turnOn])
}
