import type { ConvexReactClient } from 'convex/react'
import type { UIMessage } from 'ai'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL, localThreadCopyBody } from '@/shared/agents/local-thread-copy'
import type { LocalThread } from './private-thread-types'

/** How many deleted messages the copy forgets in one call. */
const REMOVE_BATCH = 20

const uploads = new Map<string, Promise<unknown>>()

/** The thread's own page and a turn sent from a browser both upload it. Two at once would mirror its folder twice. */
export function oneUploadAtATime<T>(threadId: string, work: () => Promise<T>): Promise<T> {
  const next = (uploads.get(threadId) ?? Promise.resolve()).then(work, work)
  const settled = next.catch(() => undefined).then(() => { if (uploads.get(threadId) === settled) uploads.delete(threadId) })
  uploads.set(threadId, settled)
  return next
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

/**
 * Copies what is new in a synced thread since the last upload, and mirrors its folder with "Thread and folder".
 * `removed` holds messages deleted here that the copy still has; each leaves the list once the copy forgot it.
 */
export function uploadLocalThread({ convex, bridge, owner, thread, environmentId, removed = [] }: {
  convex: Pick<ConvexReactClient, 'query' | 'mutation'>
  bridge: DesktopBridge
  owner: LocalThreadOwner
  thread: LocalThread
  environmentId: string | null
  removed?: string[]
}): Promise<{ skipped: number }> {
  const { workspaceId } = owner
  const copies = api.agents.localThreadCopies
  return oneUploadAtATime(thread.id, async () => {
    const copy = await convex.query(copies.forThread, { workspaceId, localThreadId: thread.id })
    if (!copy) return { skipped: 0 }
    const copyId = copy.copyId as Id<'localThreadCopies'>
    // What the person deleted goes first, so it never stays readable while the rest is sent.
    let saved = { messageCount: copy.messageCount, lastMessageId: copy.lastMessageId }
    while (removed.length > 0) {
      const messageIds = removed.slice(0, REMOVE_BATCH)
      saved = await convex.mutation(copies.removeMessages, { workspaceId, copyId, messageIds })
      removed.splice(0, messageIds.length)
    }
    const { messages, restarted } = await readFrom(bridge, { owner, threadId: thread.id }, saved.lastMessageId)
    const first = restarted ? 0 : Math.max(0, saved.messageCount - 1)
    for (let index = 0; index < messages.length; index += LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL) {
      const batch = messages.slice(index, index + LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL)
      await convex.mutation(copies.append, {
        workspaceId, copyId, title: thread.title,
        messages: batch.map((message, offset) => ({
          position: first + index + offset, messageId: message.id, body: localThreadCopyBody(message as never),
        })),
      })
    }
    // Copied again from the start: whatever the copy had past the thread's end was deleted here.
    if (restarted && saved.messageCount > messages.length) {
      while (!(await convex.mutation(copies.removeMessages, { workspaceId, copyId, messageIds: [], from: messages.length })).done) { /* the next batch */ }
    }
    if (copy.folderMode !== 'folder' || !thread.folder || !environmentId) return { skipped: 0 }
    const mirrored = await overlayAppClient.agentEnvironments.mirrorToFiles(workspaceId, environmentId, {
      path: thread.folder, folderId: copy.filesFolderId || null, manifest: copy.filesManifest ?? {},
    })
    await convex.mutation(copies.setFilesFolder, { workspaceId, copyId, filesFolderId: mirrored.folderId, manifest: JSON.stringify(mirrored.manifest) })
    return { skipped: mirrored.skipped.length }
  })
}
