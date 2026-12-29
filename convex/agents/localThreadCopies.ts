import { ConvexError, v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { internal } from '../_generated/api'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireServerSecret } from '../lib/auth'
import { createAgentThread } from './agentThreads'
import { workspacePlanTierFor } from '../billing/planTier'
import { FREE_PLAN_SYNCED_THREAD_LIMIT } from '../../src/shared/billing/billing-pricing'
import { FREE_SYNC_LIMIT } from '../../src/shared/billing/free-plan-limit-errors'
import { CLOUD_THREADS_NEED_PLAN } from '../../src/shared/agents/thread-work'
import { chainBodies, earlierPlaces } from './threadChain'
import { currentEnvironment } from '../lib/connectedComputers'
import { releaseImportedChat } from '../lib/importedChats'
import { IMPORTED_CHAT_SOURCE_NAMES } from '@overlay/desktop-bridge/imported-chats'
import {
  LOCAL_THREAD_COPY_MAX_BODY_CHARACTERS,
  LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL,
  localThreadCopyTranscript,
} from '../../src/shared/agents/local-thread-copy'

/**
 * Synced threads on a person's computer (internal/develop/private-threads.md). The thread runs on the computer; with
 * Sync on, the desktop app copies each new message here so the person can read it on any device and continue it in
 * the cloud. Only the person who synced it can read or change the copy. Turning Sync off deletes it.
 */

const DELETE_BATCH = 200

export async function requireCopy(ctx: QueryCtx, workspaceId: string, copyId: Id<'localThreadCopies'>) {
  const viewer = await requireNativeWorkspace(ctx, workspaceId)
  const copy = await ctx.db.get(copyId)
  if (!copy || copy.workspaceId !== workspaceId || copy.userId !== viewer.userId) throw new ConvexError('THREAD_NOT_FOUND')
  return { viewer, copy }
}

async function computerName(ctx: QueryCtx, copy: Doc<'localThreadCopies'>): Promise<string | null> {
  if (!copy.environmentId) return null
  return (await currentEnvironment(ctx, copy.environmentId))?.name ?? null
}

function summary(copy: Doc<'localThreadCopies'>, computer: string | null) {
  return {
    copyId: copy._id, agentId: copy.agentId, localThreadId: copy.localThreadId, title: copy.title,
    environmentId: copy.environmentId ?? null, computerName: computer, folderMode: copy.folderMode,
    folderName: copy.folderName ?? null, filesFolderId: copy.filesFolderId ?? null,
    messageCount: copy.messageCount, updatedAt: copy.updatedAt,
    continuesConversationId: copy.continuesConversationId ?? null, movedTo: copy.movedTo ?? null,
    continuesImportId: copy.continuesImportId ?? null,
  }
}

/** The person's synced threads in this workspace, newest first, for the sidebar on other devices. */
export const list = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const copies = await ctx.db.query('localThreadCopies')
      .withIndex('by_workspaceId_userId_updatedAt', q => q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId))
      .order('desc').take(500)
    // A thread that moved to the cloud is listed there.
    return await Promise.all(copies.filter(copy => !copy.movedTo).map(async copy => summary(copy, await computerName(ctx, copy))))
  },
})

/** Whether a thread on this computer is synced, and how far. */
export const forThread = query({
  args: { workspaceId: v.string(), localThreadId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const copy = await ctx.db.query('localThreadCopies')
      .withIndex('by_userId_localThreadId', q => q.eq('userId', viewer.userId).eq('localThreadId', args.localThreadId)).unique()
    if (!copy || copy.workspaceId !== args.workspaceId) return null
    const last = await ctx.db.query('localThreadCopyMessages')
      .withIndex('by_copyId_position', q => q.eq('copyId', copy._id)).order('desc').first()
    let filesManifest: Record<string, { sha256: string; fileId: string }> = {}
    try { filesManifest = copy.filesManifest ? JSON.parse(copy.filesManifest) : {} } catch { filesManifest = {} }
    return { ...summary(copy, await computerName(ctx, copy)), lastMessageId: last?.messageId ?? null, filesManifest }
  },
})

export const get = query({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies') },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId).catch(() => ({ copy: null }))
    return copy ? summary(copy, await computerName(ctx, copy)) : null
  },
})

/** Oldest first, a page at a time. */
export const messages = query({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireCopy(ctx, args.workspaceId, args.copyId)
    const page = await ctx.db.query('localThreadCopyMessages')
      .withIndex('by_copyId_position', q => q.eq('copyId', args.copyId)).paginate(args.paginationOpts)
    return { ...page, page: page.page.map(row => ({ position: row.position, messageId: row.messageId, body: row.body })) }
  },
})

/** Turning Sync on. Calling it again for the same thread changes nothing but the title. */
export const start = mutation({
  args: {
    workspaceId: v.string(), agentId: v.string(), localThreadId: v.string(), title: v.string(),
    environmentId: v.optional(v.string()), folderMode: v.union(v.literal('thread'), v.literal('folder')),
    folderName: v.optional(v.string()),
    /** The cloud thread this one continues, after the person moved it here. */
    continuesConversationId: v.optional(v.id('conversations')),
  },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    if (args.continuesConversationId) {
      const continued = await ctx.db.get(args.continuesConversationId)
      if (!continued || continued.workspaceId !== args.workspaceId || continued.userId !== viewer.userId
        || !continued.movedToComputer) throw new ConvexError('THREAD_NOT_FOUND')
    }
    if (args.localThreadId.length > 200 || args.agentId.length > 200) throw new ConvexError('INVALID_THREAD')
    const title = args.title.trim().slice(0, 200) || 'New thread'
    const existing = await ctx.db.query('localThreadCopies')
      .withIndex('by_userId_localThreadId', q => q.eq('userId', viewer.userId).eq('localThreadId', args.localThreadId)).unique()
    const now = Date.now()
    if (existing) {
      if (existing.workspaceId !== args.workspaceId) throw new ConvexError('THREAD_NOT_FOUND')
      await ctx.db.patch(existing._id, {
        title, folderMode: args.folderMode, folderName: args.folderName?.slice(0, 255), updatedAt: now,
        ...(args.continuesConversationId ? { continuesConversationId: args.continuesConversationId } : {}),
      })
      return existing._id
    }
    // Free syncs a limited number of threads per person in the workspace. Copies are deleted when Sync is turned off,
    // so every row counts.
    if (await workspacePlanTierFor(ctx, args.workspaceId) === 'free') {
      const synced = await ctx.db.query('localThreadCopies')
        .withIndex('by_workspaceId_userId_updatedAt', q => q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId))
        .take(FREE_PLAN_SYNCED_THREAD_LIMIT)
      if (synced.length >= FREE_PLAN_SYNCED_THREAD_LIMIT) throw new ConvexError(FREE_SYNC_LIMIT)
    }
    if (args.environmentId) {
      const environment = await ctx.db.query('agentEnvironments')
        .withIndex('by_environmentId', q => q.eq('environmentId', args.environmentId!)).unique()
      if (!environment || environment.workspaceId !== args.workspaceId || environment.approvedByUserId !== viewer.userId) {
        throw new ConvexError('COMPUTER_NOT_FOUND')
      }
    }
    return await ctx.db.insert('localThreadCopies', {
      workspaceId: args.workspaceId, userId: viewer.userId, agentId: args.agentId, localThreadId: args.localThreadId, title,
      ...(args.environmentId ? { environmentId: args.environmentId } : {}),
      folderMode: args.folderMode, ...(args.folderName ? { folderName: args.folderName.slice(0, 255) } : {}),
      ...(args.continuesConversationId ? { continuesConversationId: args.continuesConversationId } : {}),
      messageCount: 0, createdAt: now, updatedAt: now,
    })
  },
})

/** Adds or replaces messages by their place in the thread; a reply that grew is sent again at the same place. */
export const append = mutation({
  args: {
    workspaceId: v.string(), copyId: v.id('localThreadCopies'), title: v.optional(v.string()),
    messages: v.array(v.object({ position: v.number(), messageId: v.string(), body: v.string() })),
  },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    if (args.messages.length > LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL) throw new ConvexError('TOO_MANY_MESSAGES')
    let count = copy.messageCount
    for (const message of args.messages) {
      if (!Number.isInteger(message.position) || message.position < 0 || message.messageId.length > 200
        || message.body.length > LOCAL_THREAD_COPY_MAX_BODY_CHARACTERS) throw new ConvexError('INVALID_MESSAGE')
      const saved = await ctx.db.query('localThreadCopyMessages')
        .withIndex('by_copyId_position', q => q.eq('copyId', copy._id).eq('position', message.position)).unique()
      if (saved) {
        if (saved.body !== message.body || saved.messageId !== message.messageId) {
          await ctx.db.patch(saved._id, { messageId: message.messageId, body: message.body })
        }
      } else {
        await ctx.db.insert('localThreadCopyMessages', { copyId: copy._id, ...message })
      }
      count = Math.max(count, message.position + 1)
    }
    await ctx.db.patch(copy._id, {
      messageCount: count, updatedAt: Date.now(), ...(args.title?.trim() ? { title: args.title.trim().slice(0, 200) } : {}),
    })
    return { messageCount: count }
  },
})

/** A copied message can be 400,000 characters, so only a few are read at once. */
const REMOVE_BATCH = 20

/**
 * The person deleted or retried a turn on the computer, so the copy forgets those messages too. The places left empty
 * stay empty: the copy is read in order, and the next upload continues after the last message left. `from` removes
 * everything at that place and after, a batch at a time until `done`.
 */
export const removeMessages = mutation({
  args: {
    workspaceId: v.string(), copyId: v.id('localThreadCopies'),
    messageIds: v.array(v.string()), from: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    if (args.messageIds.length > REMOVE_BATCH) throw new ConvexError('TOO_MANY_MESSAGES')
    for (const messageId of args.messageIds) {
      const row = await ctx.db.query('localThreadCopyMessages')
        .withIndex('by_copyId_messageId', q => q.eq('copyId', copy._id).eq('messageId', messageId)).first()
      if (row) await ctx.db.delete(row._id)
    }
    let done = true
    if (args.from !== undefined) {
      const rows = await ctx.db.query('localThreadCopyMessages')
        .withIndex('by_copyId_position', q => q.eq('copyId', copy._id).gte('position', args.from!)).take(REMOVE_BATCH)
      for (const row of rows) await ctx.db.delete(row._id)
      done = rows.length < REMOVE_BATCH
    }
    const last = await ctx.db.query('localThreadCopyMessages')
      .withIndex('by_copyId_position', q => q.eq('copyId', copy._id)).order('desc').first()
    const messageCount = last ? last.position + 1 : 0
    await ctx.db.patch(copy._id, { messageCount, updatedAt: Date.now() })
    return { messageCount, lastMessageId: last?.messageId ?? null, done }
  },
})

/** Where the thread's folder is mirrored in Overlay Files. */
export const setFilesFolder = mutation({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies'), filesFolderId: v.string(), manifest: v.string() },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    if (args.manifest.length > 600_000) throw new ConvexError('MANIFEST_TOO_LARGE')
    await ctx.db.patch(copy._id, { filesFolderId: args.filesFolderId.slice(0, 200), filesManifest: args.manifest, updatedAt: Date.now() })
    return null
  },
})

async function deleteCopy(ctx: MutationCtx, copyId: Id<'localThreadCopies'>) {
  const rows = await ctx.db.query('localThreadCopyMessages')
    .withIndex('by_copyId_position', q => q.eq('copyId', copyId)).take(DELETE_BATCH)
  for (const row of rows) await ctx.db.delete(row._id)
  if (rows.length === DELETE_BATCH) {
    await ctx.scheduler.runAfter(0, internal.agents.localThreadCopies.finishDeleting, { copyId })
    return
  }
  const [commands, replies] = await Promise.all([
    ctx.db.query('localThreadCommands').withIndex('by_copyId_createdAt', q => q.eq('copyId', copyId)).take(DELETE_BATCH),
    ctx.db.query('localThreadReplies').withIndex('by_copyId', q => q.eq('copyId', copyId)).collect(),
  ])
  for (const row of [...commands, ...replies]) await ctx.db.delete(row._id)
  if (commands.length === DELETE_BATCH) {
    await ctx.scheduler.runAfter(0, internal.agents.localThreadCopies.finishDeleting, { copyId })
    return
  }
  const copy = await ctx.db.get(copyId)
  if (copy) await ctx.db.delete(copyId)
}

/** For a deleted account: discards the next copies. Returns how many. */
export async function discardCopiesOf(ctx: MutationCtx, userId: string, limit: number): Promise<number> {
  const copies = await ctx.db.query('localThreadCopies').withIndex('by_userId_localThreadId', q => q.eq('userId', userId)).take(limit)
  for (const copy of copies) {
    await ctx.db.patch(copy._id, { userId: `deleted:${userId}` })
    await ctx.scheduler.runAfter(0, internal.agents.localThreadCopies.finishDeleting, { copyId: copy._id })
  }
  return copies.length
}

/**
 * Turning Sync off, or deleting the thread on its computer: the copy is gone everywhere. A cloud thread that continued
 * it keeps its own messages. The folder's copy in Overlay Files stays, as any other file does.
 */
export const stop = mutation({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies') },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    // A copy whose thread moved to the cloud is that cloud thread's start: it stays until that thread is deleted.
    if (copy.movedTo) return null
    // Other devices stop showing it at once, even while its messages are still being deleted.
    await ctx.db.patch(copy._id, { userId: `deleted:${copy.userId}` })
    if (copy.continuesImportId) await releaseImportedChat(ctx, copy.continuesImportId)
    await deleteCopy(ctx, copy._id)
    return null
  },
})

export const finishDeleting = internalMutation({
  args: { copyId: v.id('localThreadCopies') },
  handler: async (ctx, args) => {
    await deleteCopy(ctx, args.copyId)
  },
})

/** Starts a cloud thread with the same agent; the agent reads the synced thread before its first reply. */
export const continueInCloud = mutation({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies') },
  handler: async (ctx, args) => {
    const { viewer, copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    const { conversationId } = await createAgentThread(ctx, {
      workspaceId: args.workspaceId, agentId: copy.agentId, userId: viewer.userId, title: copy.title,
    })
    await ctx.db.patch(conversationId, { continuedFrom: copy._id })
    return { conversationId, agentId: copy.agentId }
  },
})

/**
 * The thread on the person's computer continues in the cloud (internal/develop/private-threads.md, "Moving a thread"):
 * one new cloud thread, whose start is this copy. With "Thread and folder", the folder's copy in Files becomes the
 * cloud thread's folder. The copy then belongs to the cloud thread; the desktop app deletes the thread on the computer.
 * Free has no cloud threads.
 */
export const moveToCloud = mutation({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies'), requireFolder: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { viewer, copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    if (copy.movedTo) {
      const moved = await ctx.db.get(copy.movedTo)
      if (moved && moved.deletedAt === undefined) return { conversationId: copy.movedTo, agentId: copy.agentId }
    }
    if (await workspacePlanTierFor(ctx, args.workspaceId) === 'free') throw new ConvexError(CLOUD_THREADS_NEED_PLAN)
    if (args.requireFolder && !copy.filesFolderId) throw new ConvexError('THREAD_MOVE_FOLDER_UNSYNCED')
    const { conversationId } = await createAgentThread(ctx, {
      workspaceId: args.workspaceId, agentId: copy.agentId, userId: viewer.userId, title: copy.title,
    })
    const folderId = copy.filesFolderId ? ctx.db.normalizeId('files', copy.filesFolderId) : null
    const folder = folderId ? await ctx.db.get(folderId) : null
    await ctx.db.patch(conversationId, {
      continuedFrom: copy._id,
      // Saved on purpose, even without a folder, so the desktop app doesn't move the new thread back to the computer.
      work: {
        computer: { kind: 'cloud' },
        folders: folder && folder.type === 'folder' && folder.deletedAt === undefined
          ? [{ source: 'overlay', fileId: folder._id, name: folder.name }] : [],
      },
    })
    await ctx.db.patch(copy._id, { movedTo: conversationId, updatedAt: Date.now() })
    return { conversationId, agentId: copy.agentId }
  },
})

/** For a cloud thread that continues a synced one or an imported chat: that text, for the agent's instructions. */
export const transcriptByServer = query({
  args: { serverSecret: v.string(), conversationId: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const id = ctx.db.normalizeId('conversations', args.conversationId)
    const conversation = id ? await ctx.db.get(id) : null
    if (conversation?.continuedFromImport) {
      const chat = await ctx.db.get(conversation.continuedFromImport)
      if (!chat || chat.userId !== conversation.userId) return null
      const bodies = await chainBodies(ctx, [{ kind: 'import', chat }], 400)
      return { title: chat.title, computerName: null, importedFrom: IMPORTED_CHAT_SOURCE_NAMES[chat.source], text: localThreadCopyTranscript(bodies) }
    }
    if (!conversation?.continuedFrom) return null
    const copy = await ctx.db.get(conversation.continuedFrom)
    // Only for the person whose thread it was, and never once they turned Sync off.
    if (!copy || copy.userId !== conversation.userId) return null
    // Everything said before, wherever it ran: a thread that moved more than once carries all of it.
    const bodies = await chainBodies(ctx, await earlierPlaces(ctx, { kind: 'cloud', conversation }, copy.userId), 400)
    return { title: copy.title, computerName: await computerName(ctx, copy), importedFrom: null, text: localThreadCopyTranscript(bodies) }
  },
})
