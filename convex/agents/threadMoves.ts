import { ConvexError, v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { mutation, query, type QueryCtx } from '../_generated/server'
import type { Id } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireServerSecret } from '../lib/auth'
import { workspacePlanTierFor } from '../billing/planTier'
import { localThreadCopyTranscript } from '../../src/shared/agents/local-thread-copy'
import { ownImportedChat, personalChief } from '../lib/importedChats'
import { IMPORTED_CHAT_SOURCE_NAMES, importedChatInstructions } from '@overlay/desktop-bridge/imported-chats'
import { namedFolderChanges, type StoredWorkChange } from '../../src/shared/agents/folder-changes'
import { hydrateRemoteMessages } from '../lib/remoteMessageText'
import { roomMessageView } from '../collaboration/directMessages'
import { chainBodies, earlierPlaces, inThread, latestPlace, type Place } from './threadChain'

/**
 * Moving one of the person's agent threads between the cloud and their computer, at any point
 * (internal/develop/private-threads.md, "Moving a thread"). To the person it stays one thread: the part said in the
 * cloud stays here and is shown above the part on the computer, and the computer's agent is given its words. Only the
 * person whose thread it is can move it or read the earlier part.
 */

const EARLIER_MESSAGES = 400

async function requireOwnThread(ctx: QueryCtx, args: { workspaceId: string; conversationId: Id<'conversations'> }) {
  const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
  const conversation = await ctx.db.get(args.conversationId)
  if (!conversation || conversation.deletedAt !== undefined || conversation.workspaceId !== args.workspaceId
    || !conversation.agentId || conversation.isAutomation || conversation.userId !== viewer.userId) {
    throw new ConvexError('THREAD_NOT_FOUND')
  }
  return { viewer, conversation }
}

/** The most read for one page of a moved thread's cloud part, whose replies carry their tool rows. */
const EARLIER_PAGE_BYTES = 4_000_000

/**
 * The cloud thread continues on the person's computer. Its messages stay, and it runs no more cloud turns
 * (`conversations.startAgentRun` refuses them). The computer gets the earlier part through the desktop app.
 */
export const moveToComputer = mutation({
  args: {
    workspaceId: v.string(), conversationId: v.id('conversations'),
    environmentId: v.optional(v.string()), computerName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { viewer, conversation } = await requireOwnThread(ctx, args)
    if (args.environmentId) {
      const environment = await ctx.db.query('agentEnvironments')
        .withIndex('by_environmentId', q => q.eq('environmentId', args.environmentId!)).unique()
      if (!environment || environment.workspaceId !== args.workspaceId || environment.approvedByUserId !== viewer.userId
        || environment.revokedAt !== undefined) throw new ConvexError('THREAD_WORK_MAC_UNAVAILABLE')
    }
    const computerName = args.computerName?.trim().slice(0, 120)
    await ctx.db.patch(conversation._id, {
      movedToComputer: {
        at: Date.now(),
        ...(args.environmentId ? { environmentId: args.environmentId } : {}),
        ...(computerName ? { computerName } : {}),
      },
    })
    return { agentId: conversation.agentId!, title: conversation.title, folders: conversation.work?.folders ?? [] }
  },
})

/**
 * The earlier, cloud part of a thread that moved to the person's computer, oldest first, for showing above it. Each
 * message is what the thread showed in the cloud, with its tool rows, plan, images and times, so moving changes nothing
 * the person already read.
 */
export const earlierMessages = query({
  args: { workspaceId: v.string(), conversationId: v.id('conversations'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireOwnThread(ctx, args)
    const page = await ctx.db.query('conversationMessages')
      .withIndex('by_conversationId', q => q.eq('conversationId', args.conversationId))
      .paginate({ ...args.paginationOpts, maximumBytesRead: EARLIER_PAGE_BYTES })
    const messages = await hydrateRemoteMessages(ctx, page.page.filter(inThread))
    return { ...page, page: messages.map(message => ({
      id: message._id as string, role: message.role, text: message.content, createdAt: message.createdAt, message: roomMessageView(message),
    })) }
  },
})

/**
 * Where a cloud thread stands in a move: whether it moved to a computer (and whether the thread there is synced, so
 * other devices can open it), and the synced thread from a computer it continues, which is shown above it.
 */
export const forConversation = query({
  // Any id from the address bar: one that isn't a thread of the viewer's answers null instead of failing the page.
  args: { workspaceId: v.string(), conversationId: v.string() },
  handler: async (ctx, args) => {
    const conversationId = ctx.db.normalizeId('conversations', args.conversationId)
    if (!conversationId) return null
    let found
    try {
      found = await requireOwnThread(ctx, { workspaceId: args.workspaceId, conversationId })
    } catch {
      return null
    }
    const { viewer, conversation } = found
    const earlier = conversation.continuedFrom ? await ctx.db.get(conversation.continuedFrom) : null
    // Where the thread is now: an old link opens it there. A thread on a computer opens there only when synced.
    const latest = await latestPlace(ctx, { kind: 'cloud', conversation }, viewer.userId)
    return {
      agentId: conversation.agentId ?? null,
      /** The chat imported from another AI app that this thread continues, shown above it. */
      importId: conversation.continuedFromImport ?? null,
      movedToComputer: conversation.movedToComputer
        ? {
          at: conversation.movedToComputer.at,
          computerName: conversation.movedToComputer.computerName ?? await environmentName(ctx, conversation.movedToComputer.environmentId),
          localThreadId: latest.kind === 'computer' ? latest.copy.localThreadId : null,
          // It came back to the cloud since, as a newer cloud thread.
          conversationId: latest.kind === 'cloud' && latest.conversation._id !== conversation._id ? latest.conversation._id : null,
        }
        : null,
      earlier: earlier && earlier.userId === viewer.userId && earlier.movedTo === conversation._id
        ? {
          copyId: earlier._id, title: earlier.title, computerName: await environmentName(ctx, earlier.environmentId), movedAt: conversation.createdAt,
          folderName: earlier.folderMode === 'folder' && earlier.filesFolderId ? earlier.folderName ?? null : null,
        }
        : null,
    }
  },
})

async function environmentName(ctx: Pick<QueryCtx, 'db'>, environmentId: string | undefined): Promise<string | null> {
  if (!environmentId) return null
  const environment = await ctx.db.query('agentEnvironments')
    .withIndex('by_environmentId', q => q.eq('environmentId', environmentId)).unique()
  return environment?.name ?? null
}

/** A place's line in the thread's history, and the move that ended it. */
async function historyPart(ctx: Pick<QueryCtx, 'db'>, place: Place) {
  if (place.kind === 'cloud') {
    const { conversation } = place
    const folder = conversation.work?.folders?.find(entry => entry.source === 'overlay')
    return {
      kind: 'cloud' as const, id: conversation._id as string,
      computerName: conversation.movedToComputer?.computerName ?? await environmentName(ctx, conversation.movedToComputer?.environmentId),
      folderName: folder?.name ?? null,
      folderChanges: namedFolderChanges(conversation.folderChanges as StoredWorkChange[] | undefined),
    }
  }
  if (place.kind === 'import') {
    return {
      kind: 'import' as const, id: place.chat._id as string, source: place.chat.source, title: place.chat.title,
      computerName: null, folderName: place.chat.folder ?? null,
    }
  }
  const { copy } = place
  return {
    kind: 'computer' as const, id: copy._id as string, computerName: await environmentName(ctx, copy.environmentId),
    folderName: copy.folderMode === 'folder' && copy.filesFolderId ? copy.folderName ?? null : null,
    // A copy keeps each change on the message before it.
    folderChanges: [],
  }
}

/**
 * Every place a thread ran, up to and including the one named, oldest first, so a thread that moved more than once
 * shows all of it (internal/develop/private-threads.md, "Moving a thread"). Each line says where the thread went
 * next, for the status line under it. Only the person whose thread it is.
 */
export const history = query({
  args: { workspaceId: v.string(), kind: v.union(v.literal('cloud'), v.literal('computer'), v.literal('import')), id: v.string() },
  handler: async (ctx, args) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    } catch {
      return null
    }
    let place: Place | null = null
    if (args.kind === 'cloud') {
      const id = ctx.db.normalizeId('conversations', args.id)
      const conversation = id ? await ctx.db.get(id) : null
      if (conversation && conversation.workspaceId === args.workspaceId && conversation.userId === viewer.userId
        && conversation.deletedAt === undefined && conversation.agentId) place = { kind: 'cloud', conversation }
    } else if (args.kind === 'import') {
      const chat = await ownImportedChat(ctx, { workspaceId: args.workspaceId, userId: viewer.userId }, args.id)
      if (chat) place = { kind: 'import', chat }
    } else {
      const id = ctx.db.normalizeId('localThreadCopies', args.id)
      const copy = id ? await ctx.db.get(id) : null
      if (copy && copy.workspaceId === args.workspaceId && copy.userId === viewer.userId) place = { kind: 'computer', copy }
    }
    if (!place) return null
    const places = [...await earlierPlaces(ctx, place, viewer.userId), place]
    return await Promise.all(places.map(entry => historyPart(ctx, entry)))
  },
})

/**
 * For the desktop app, through Overlay's server, when the person moves a cloud thread to their computer: its words,
 * for the agent there. The same for a chat they imported from an export file and continue there, with their chief. Only
 * the person whose thread or chat it is.
 */
export const earlierTextByServer = query({
  args: { serverSecret: v.string(), workspaceId: v.string(), userId: v.string(), conversationId: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const chat = await ownImportedChat(ctx, args, args.conversationId)
    if (chat) {
      const chief = await personalChief(ctx, args)
      if (!chief) return null
      return { agentId: chief.agentId, title: chat.title, text: importedChatInstructions({
        title: chat.title, app: IMPORTED_CHAT_SOURCE_NAMES[chat.source],
        text: localThreadCopyTranscript(await chainBodies(ctx, [{ kind: 'import', chat }], EARLIER_MESSAGES)),
      }) }
    }
    const id = ctx.db.normalizeId('conversations', args.conversationId)
    const conversation = id ? await ctx.db.get(id) : null
    if (!conversation || conversation.deletedAt !== undefined || conversation.workspaceId !== args.workspaceId
      || conversation.userId !== args.userId || !conversation.agentId) return null
    // Everything said in the thread so far, wherever it ran: a thread that moved before carries all of it.
    const place: Place = { kind: 'cloud', conversation }
    const bodies = await chainBodies(ctx, [...await earlierPlaces(ctx, place, args.userId), place], EARLIER_MESSAGES)
    return { agentId: conversation.agentId, title: conversation.title, text: localThreadCopyTranscript(bodies) }
  },
})

/** Free runs agent threads on the person's computer only; cloud threads need a paid plan. */
export async function cloudThreadsAllowed(ctx: Pick<QueryCtx, 'db'>, workspaceId: string): Promise<boolean> {
  return await workspacePlanTierFor(ctx, workspaceId) !== 'free'
}

/** Whether this workspace may run agent threads in the cloud, for the Runs on menu. */
export const cloudAllowed = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, args) => {
    try {
      await requireNativeWorkspace(ctx, args.workspaceId)
    } catch {
      return null
    }
    return await cloudThreadsAllowed(ctx, args.workspaceId)
  },
})
