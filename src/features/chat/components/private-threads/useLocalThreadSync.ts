'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConvex, useConvexAuth, useMutation, useQuery } from 'convex/react'
import type { UIMessage } from 'ai'
import { toast } from '@overlay/ui/primitives'
import { LOCAL_IMPORT_PREFIX, type DesktopBridge } from '@overlay/desktop-bridge'
import type { ImportedMessage } from '@overlay/desktop-bridge/imported-chats'
import { chatPieces } from '@/features/chat-import/lib/upload'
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

/** How many deleted messages the copy forgets in one call. */
const REMOVE_BATCH = 20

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

/** What the thread continues, as Sync records it. An imported chat is sent with the messages instead. */
function continuedPlace(continues: string | null | undefined) {
  return !continues || continues.startsWith(LOCAL_IMPORT_PREFIX) ? {} : { continuesConversationId: continues as Id<'conversations'> }
}

/** The imported chat on this computer a thread continues, whole. Null when it was removed here. */
async function readLocalImport(bridge: DesktopBridge, owner: LocalThreadOwner, id: string) {
  const messages: ImportedMessage[] = []
  for (let from: number | null = 0; from !== null;) {
    const page: Awaited<ReturnType<typeof bridge.call<'localChats.get'>>> = await bridge.call('localChats.get', { owner, id, from })
    if (!page) return null
    messages.push(...page.messages)
    if (page.next !== null) { from = page.next; continue }
    const { source, title, folder, createdAt, updatedAt } = page.chat
    return { source, sourceId: id.slice(source.length + 1), title, createdAt, updatedAt, ...(folder ? { folder } : {}), messages }
  }
  return null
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
  const removeFromCopy = useMutation(api.agents.localThreadCopies.removeMessages)
  const attach = useMutation(api.chat.importedChats.attach)
  const stop = useMutation(api.agents.localThreadCopies.stop)
  const setFilesFolder = useMutation(api.agents.localThreadCopies.setFilesFolder)
  const moveCopyToCloud = useMutation(api.agents.localThreadCopies.moveToCloud)
  const [changing, setChanging] = useState(false)
  // One upload at a time; a turn that ends during one starts another after it.
  const running = useRef(false)
  const again = useRef(false)
  const uploading = useRef<Promise<void>>(Promise.resolve())
  /** Messages deleted here that the copy still has. */
  const removed = useRef<string[]>([])
  const latest = useRef({ copy, thread, environmentId })
  useEffect(() => { latest.current = { copy, thread, environmentId } })

  const convex = useConvex()

  // Copies whose imported chat is already sent: it never changes once a thread continues it.
  const importSent = useRef(new Set<string>())
  /** Sends the imported chat this thread continues, so other devices and the cloud have the whole thread. */
  const sendLocalImport = useCallback(async (current: NonNullable<typeof copy>, continues: string) => {
    if (importSent.current.has(current.copyId)) return
    const chat = await readLocalImport(bridge, owner, continues.slice(LOCAL_IMPORT_PREFIX.length))
    if (!chat) return
    const saved = current.continuesImportId
      ? await convex.query(api.chat.importedChats.get, { workspaceId, chatId: current.continuesImportId }) : null
    const sent = saved?.messageCount ?? 0
    if (!saved || sent < chat.messages.length) {
      for (const piece of chatPieces(chat, sent)) {
        await attach({ workspaceId, copyId: current.copyId as Id<'localThreadCopies'>, chat: piece })
      }
    }
    importSent.current.add(current.copyId)
  }, [attach, bridge, convex, owner, workspaceId])

  /** Copies what is new since the last upload, and mirrors the folder with "Thread and folder". */
  const uploadOnce = useCallback(async (current: NonNullable<typeof copy>) => {
    const { thread: currentThread, environmentId: computer } = latest.current
    const copyId = current.copyId as Id<'localThreadCopies'>
    if (currentThread.continues?.startsWith(LOCAL_IMPORT_PREFIX)) await sendLocalImport(current, currentThread.continues)
    // What the person deleted goes first, so it never stays readable while the rest is sent.
    let saved = { messageCount: current.messageCount, lastMessageId: current.lastMessageId }
    while (removed.current.length > 0) {
      const messageIds = removed.current.slice(0, REMOVE_BATCH)
      saved = await removeFromCopy({ workspaceId, copyId, messageIds })
      removed.current.splice(0, messageIds.length)
    }
    const { messages, restarted } = await readFrom(bridge, { owner, threadId: currentThread.id }, saved.lastMessageId)
    const first = restarted ? 0 : Math.max(0, saved.messageCount - 1)
    for (let index = 0; index < messages.length; index += LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL) {
      const batch = messages.slice(index, index + LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL)
      await append({
        workspaceId, copyId, title: currentThread.title,
        messages: batch.map((message, offset) => ({
          position: first + index + offset, messageId: message.id, body: localThreadCopyBody(message as never),
        })),
      })
    }
    // Copied again from the start: whatever the copy had past the thread's end was deleted here.
    if (restarted && saved.messageCount > messages.length) {
      while (!(await removeFromCopy({ workspaceId, copyId, messageIds: [], from: messages.length })).done) { /* the next batch */ }
    }
    if (current.folderMode === 'folder' && currentThread.folder && computer) {
      const mirrored = await overlayAppClient.agentEnvironments.mirrorToFiles(workspaceId, computer, {
        path: currentThread.folder,
        folderId: current.filesFolderId || null,
        manifest: (current.filesManifest ?? {}) as Manifest,
      })
      await setFilesFolder({ workspaceId, copyId, filesFolderId: mirrored.folderId, manifest: JSON.stringify(mirrored.manifest) })
      if (mirrored.skipped.length) {
        toast(`${mirrored.skipped.length} ${mirrored.skipped.length === 1 ? 'file wasn’t' : 'files weren’t'} uploaded: they are too large, or the folder is over its limit.`)
      }
    }
  }, [append, bridge, owner, removeFromCopy, sendLocalImport, setFilesFolder, workspaceId])

  const upload = useCallback(async () => {
    if (running.current) { again.current = true; return }
    running.current = true
    let finished = () => {}
    uploading.current = new Promise((resolve) => { finished = resolve })
    try {
      do {
        again.current = false
        const current = latest.current.copy
        if (!current) {
          // Not synced, so there is nothing to forget. While it loads, the ids wait.
          if (current === null) removed.current = []
          return
        }
        await uploadOnce(current)
      } while (again.current)
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t sync this thread. It will try again after the next turn.'))
    } finally {
      running.current = false
      finished()
    }
  }, [uploadOnce])

  /** The person deleted these messages here, so the copy forgets them too. */
  const forget = useCallback((messageIds: readonly string[]) => {
    removed.current.push(...messageIds)
    void upload()
  }, [upload])

  /**
   * Changes the thread's folder. Sync keeps one folder in Files the same as this one, removing what is no longer
   * there, so the next folder must never be compared with the last one's copy: that would empty it. The last copy
   * stays in Files as it is, and the next folder gets its own, or `files` when it was copied from there.
   */
  const changeFolder = useCallback(async (
    apply: () => Promise<LocalThread>, files?: { folderId: string; name: string; manifest: Manifest },
  ): Promise<LocalThread> => {
    while (running.current) await uploading.current
    const { copy: current, environmentId: computer } = latest.current
    if (!current) return await apply()
    const copyId = current.copyId as Id<'localThreadCopies'>
    running.current = true
    let finished = () => {}
    uploading.current = new Promise((resolve) => { finished = resolve })
    try {
      if (current.filesFolderId) await setFilesFolder({ workspaceId, copyId, filesFolderId: '', manifest: '{}' })
      const changed = await apply()
      const mirrors = Boolean(changed.folder && computer && (files || current.folderMode === 'folder'))
      if (mirrors) await approveThisComputerFolder(overlayAppClient.agentEnvironments, workspaceId, computer!, changed.folder!)
      if (mirrors || current.folderMode === 'folder') {
        await start({
          workspaceId, agentId: changed.agentId, localThreadId: changed.id, title: changed.title, folderMode: 'folder',
          ...(changed.folder ? { folderName: files?.name ?? folderName(changed.folder) } : {}),
        })
      }
      if (mirrors && files) await setFilesFolder({ workspaceId, copyId, filesFolderId: files.folderId, manifest: JSON.stringify(files.manifest) })
      latest.current = {
        ...latest.current, thread: changed,
        copy: {
          ...current, folderMode: mirrors ? 'folder' : current.folderMode,
          filesFolderId: mirrors && files ? files.folderId : null, filesManifest: mirrors && files ? files.manifest : {},
        },
      }
      return changed
    } finally {
      running.current = false
      finished()
    }
  }, [setFilesFolder, start, workspaceId])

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
        ...continuedPlace(thread.continues),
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
          ...continuedPlace(thread.continues),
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
    forget,
    changeFolder,
    moveToCloud,
    /** The cloud thread this one continues, after it moved here. */
    continuesConversationId: copy?.continuesConversationId ?? null,
  }), [changeFolder, changing, copy, forget, moveToCloud, turnOff, turnOn])
}
