import { ConvexError, v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { mutation, query, type QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireServerSecret } from '../lib/auth'
import { workspacePlanTierFor } from '../billing/planTier'
import { localThreadCopyTranscript } from '../../src/shared/agents/local-thread-copy'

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

/** A message as plain words, the way the earlier part of a moved thread is shown and given to the agent. */
function earlierMessage(row: Doc<'conversationMessages'>) {
  return { id: row._id as string, role: row.role, text: row.content, createdAt: row._creationTime }
}

/** The thread's own messages: no side threads, and only the first answer of a regenerated reply. */
function inThread(row: Doc<'conversationMessages'>): boolean {
  return row.threadRootMessageId === undefined && (row.variantIndex ?? 0) === 0 && row.content.trim().length > 0
}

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

/** The earlier, cloud part of a thread that moved to the person's computer, oldest first, for showing above it. */
export const earlierMessages = query({
  args: { workspaceId: v.string(), conversationId: v.id('conversations'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireOwnThread(ctx, args)
    const page = await ctx.db.query('conversationMessages')
      .withIndex('by_conversationId', q => q.eq('conversationId', args.conversationId)).paginate(args.paginationOpts)
    return { ...page, page: page.page.filter(inThread).map(earlierMessage) }
  },
})

/**
 * Where a cloud thread stands in a move: whether it moved to a computer (and whether the thread there is synced, so
 * other devices can open it), and the synced thread from a computer it continues, which is shown above it.
 */
export const forConversation = query({
  args: { workspaceId: v.string(), conversationId: v.id('conversations') },
  handler: async (ctx, args) => {
    let found
    try {
      found = await requireOwnThread(ctx, args)
    } catch {
      return null
    }
    const { viewer, conversation } = found
    const continued = await ctx.db.query('localThreadCopies')
      .withIndex('by_continuesConversationId', q => q.eq('continuesConversationId', conversation._id)).first()
    const earlier = conversation.continuedFrom ? await ctx.db.get(conversation.continuedFrom) : null
    const computerName = async (environmentId: string | undefined) => {
      if (!environmentId) return null
      const environment = await ctx.db.query('agentEnvironments')
        .withIndex('by_environmentId', q => q.eq('environmentId', environmentId)).unique()
      return environment?.name ?? null
    }
    return {
      movedToComputer: conversation.movedToComputer
        ? {
          at: conversation.movedToComputer.at,
          computerName: conversation.movedToComputer.computerName ?? await computerName(conversation.movedToComputer.environmentId),
          // The synced thread there, when Sync is on; other devices open it in place of this one.
          localThreadId: continued && continued.userId === viewer.userId ? continued.localThreadId : null,
        }
        : null,
      earlier: earlier && earlier.userId === viewer.userId && earlier.movedTo === conversation._id
        ? {
          copyId: earlier._id, title: earlier.title, computerName: await computerName(earlier.environmentId), movedAt: conversation.createdAt,
          folderName: earlier.folderMode === 'folder' && earlier.filesFolderId ? earlier.folderName ?? null : null,
        }
        : null,
    }
  },
})

/**
 * For the desktop app, through Overlay's server, when the person moves a cloud thread to their computer: its words,
 * for the agent there. Only the person whose thread it is.
 */
export const earlierTextByServer = query({
  args: { serverSecret: v.string(), workspaceId: v.string(), userId: v.string(), conversationId: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const id = ctx.db.normalizeId('conversations', args.conversationId)
    const conversation = id ? await ctx.db.get(id) : null
    if (!conversation || conversation.deletedAt !== undefined || conversation.workspaceId !== args.workspaceId
      || conversation.userId !== args.userId || !conversation.agentId) return null
    const bodies: string[] = []
    // A thread that itself came from a computer starts with what was said there.
    const earlier = conversation.continuedFrom ? await ctx.db.get(conversation.continuedFrom) : null
    if (earlier && earlier.userId === args.userId) {
      const rows = await ctx.db.query('localThreadCopyMessages')
        .withIndex('by_copyId_position', q => q.eq('copyId', earlier._id)).order('desc').take(EARLIER_MESSAGES)
      bodies.push(...rows.reverse().map(row => row.body))
    }
    const rows = await ctx.db.query('conversationMessages')
      .withIndex('by_conversationId', q => q.eq('conversationId', conversation._id)).order('desc').take(EARLIER_MESSAGES)
    for (const row of rows.reverse()) {
      if (!inThread(row)) continue
      bodies.push(JSON.stringify({ id: row._id, role: row.role, parts: [{ type: 'text', text: row.content }] }))
    }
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
