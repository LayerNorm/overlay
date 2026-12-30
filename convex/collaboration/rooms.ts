import { v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { mutation, query } from '../_generated/server'
import type { QueryCtx } from '../_generated/server'
import type { Id } from '../_generated/dataModel'
import { hydrateRemoteMessage, hydrateRemoteMessages } from '../lib/remoteMessageText'
import { EMPTY_MESSAGE_PAGE, messagePageArgs, messagePosition, readMessagePage } from '../lib/messagePages'
import { searchThread } from '../lib/threadSearch'
import { conversationAudienceIsShared } from '../lib/roomAudience'
import { isSharedAgentThread } from '../lib/threadAgents'
import { nativeThreadCompatibility } from '../lib/nativeThreadCompatibility'
import {
  addParticipantFor,
  deleteRoomMessage,
  editRoomMessage,
  listParticipantsFor,
  listPresenceFor,
  listThreadFollowsFor,
  nativeRoomActor,
  onlyReadsSharedThread,
  removeParticipantFor,
  requireConversationRead,
  roomMessageView,
  setThreadFollowFor,
  updateParticipantStateFor,
  upsertPresenceFor,
} from './directMessages'
import { publicStreamCursorValidator, readActivePublicStreamUpdates, readActivePublicStreams } from '../lib/publicStreamRead'
import {
  listPinsFor,
  listReactionsFor,
  listSavedMessagesFor,
  setPinnedFor,
  setReactionFor,
  setSavedFor,
} from './channels'

const roomArgs = { workspaceId: v.string(), conversationId: v.id('conversations') }
const DENIED = new Set(['Unauthorized', 'WORKSPACE_ACCESS_DENIED', 'CONVERSATION_ACCESS_DENIED'])

/** A room the signed-in member may read, or null. Reads never throw for missing access. */
async function readableRoom(ctx: QueryCtx, args: { workspaceId: string; conversationId: Id<'conversations'> }) {
  try {
    const actor = await nativeRoomActor(ctx, args.workspaceId)
    const access = await requireConversationRead(ctx, { ...actor, conversationId: args.conversationId })
    const type = access.conversation.conversationType ?? 'personal'
    return type === 'dm' || type === 'channel' ? access : null
  } catch (error) {
    if (error instanceof Error && DENIED.has(error.message)) return null
    throw error
  }
}

/** A readable room's type and scope, so a chat link can be routed to the right view. Null without access. */
export const scope = query({
  args: roomArgs,
  handler: async (ctx, args) => {
    const room = await readableRoom(ctx, args)
    if (!room) return null
    const conversationType = room.conversation.conversationType === 'channel' ? 'channel' as const : 'dm' as const
    return { conversationType, scope: room.conversation.scope === 'personal' ? 'personal' as const : 'workspace' as const }
  },
})

/**
 * Whether new messages may be posted to this conversation or one of its threads, live. Send still
 * enforces it on the server; this lets the composer reflect it without a request per open or focus.
 * Null when the member cannot access the conversation.
 */
export const compatibility = query({
  args: { ...roomArgs, threadRootMessageId: v.optional(v.id('conversationMessages')) },
  handler: async (ctx, args) => {
    try {
      const actor = await nativeRoomActor(ctx, args.workspaceId)
      const access = await requireConversationRead(ctx, { ...actor, conversationId: args.conversationId })
      return {
        compatibility: await nativeThreadCompatibility(ctx, access.conversation, args.threadRootMessageId),
        agentId: access.conversation.agentId ?? null,
      }
    } catch (error) {
      if (error instanceof Error && (DENIED.has(error.message) || error.message === 'INVALID_THREAD_ROOT')) return null
      throw error
    }
  },
})

/**
 * A remote agent run's liveness in a room the member may read, live: the heartbeat and open tools the agent host
 * reports, without the run's transcript or another room's runs. Null without access or before the first heartbeat.
 */
export const runLiveness = query({
  args: { ...roomArgs, runId: v.string() },
  handler: async (ctx, args) => {
    if (args.runId.length > 200) return null
    const room = await readableRoom(ctx, args)
    if (!room) return null
    const run = await ctx.db.query('conversationAgentRuns').withIndex('by_externalRunId', q => q.eq('externalRunId', args.runId)).unique()
    return run?.conversationId === args.conversationId ? run.liveness ?? null : null
  },
})

/** The room's header facts for a member who may read it, or null; drives the unavailable state. */
export const access = query({
  args: roomArgs,
  handler: async (ctx, args) => {
    const room = await readableRoom(ctx, args)
    if (!room) return null
    return {
      title: room.conversation.title,
      conversationType: room.conversation.conversationType as 'dm' | 'channel',
      externalPlatform: room.conversation.externalPlatform ?? null,
      /** A thread with one agent, which loads shorter pages than people's messages do. */
      isAgentThread: Boolean(room.conversation.agentId),
    }
  },
})

/** Searches a room's messages and replies, including ones that aren't loaded. */
export const search = query({
  args: { ...roomArgs, query: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => await readableRoom(ctx, args)
    ? await searchThread(ctx, args.conversationId, args) : { matches: [], cursor: null },
})

/** What the Pinned and Saved lists show of a room's messages, wherever they are in the history. */
async function listedMessages(ctx: QueryCtx, conversationId: Id<'conversations'>, listed: { messageId: Id<'conversationMessages'> }[]) {
  const rows = await Promise.all(listed.map(async ({ messageId }) => {
    const message = await ctx.db.get(messageId)
    if (!message || message.conversationId !== conversationId || message.deletedAt !== undefined) return null
    return {
      messageId, authorPrincipalId: message.authorPrincipalId, createdAt: message.createdAt,
      preview: message.content.slice(0, 500),
    }
  }))
  return rows.filter(row => row !== null)
}

export const pinnedMessages = query({
  args: roomArgs,
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return []
    return await listedMessages(ctx, args.conversationId,
      await listPinsFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }))
  },
})

/** The messages in this room that the person saved. Nobody else can see them. */
export const savedMessages = query({
  args: roomArgs,
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return []
    const { actorUserId } = await nativeRoomActor(ctx, args.workspaceId)
    const saved = await listSavedMessagesFor(ctx, { actorUserId, workspaceId: args.workspaceId, native: true })
    return await listedMessages(ctx, args.conversationId, saved.filter(row => row.conversationId === args.conversationId))
  },
})

/**
 * Newest-first room history, either the main timeline or one reply thread. Indexed by
 * thread root, so old roots and replies page in fully instead of falling outside a fixed scan.
 */
export const messages = query({
  args: { ...roomArgs, threadRootMessageId: v.optional(v.id('conversationMessages')), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return { page: [], isDone: true, continueCursor: '' }
    const result = await ctx.db.query('conversationMessages')
      .withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
        .eq('conversationId', args.conversationId)
        .eq('threadRootMessageId', args.threadRootMessageId))
      .order('desc')
      .paginate({ ...args.paginationOpts, numItems: Math.max(1, Math.min(100, args.paginationOpts.numItems)) })
    return { ...result, page: (await hydrateRemoteMessages(ctx, result.page)).map(roomMessageView) }
  },
})

/** Most messages one screen can ask about, and the most replies counted for each. */
const REPLY_COUNT_IDS = 100
const REPLY_COUNT_MAX = 50

/** How many replies are under each of these messages, for the ones that have any. At most 50 are counted. */
export const replyCounts = query({
  args: { ...roomArgs, messageIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return []
    const ids = [...new Set(args.messageIds)].slice(-REPLY_COUNT_IDS)
      .map(id => ctx.db.normalizeId('conversationMessages', id)).filter(id => id !== null)
    const counts = await Promise.all(ids.map(async messageId => {
      const replies = await ctx.db.query('conversationMessages')
        .withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
          .eq('conversationId', args.conversationId).eq('threadRootMessageId', messageId))
        .take(REPLY_COUNT_MAX)
      return { messageId, count: replies.filter(reply => reply.deletedAt === undefined).length }
    }))
    return counts.filter(({ count }) => count > 0)
  },
})

/**
 * One page of the main timeline or a reply thread, between exact positions, newest first. A page can be read from
 * either end, dropped and read again, or opened around one message; `readMessagePage` has the limits.
 */
export const messagePage = query({
  args: { ...roomArgs, threadRootMessageId: v.optional(v.id('conversationMessages')), ...messagePageArgs },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return EMPTY_MESSAGE_PAGE
    const page = await readMessagePage(ctx, {
      timeline: 'room', conversationId: args.conversationId, threadRootMessageId: args.threadRootMessageId,
    }, args)
    return { ...page, messages: (await hydrateRemoteMessages(ctx, page.messages)).map(roomMessageView) }
  },
})

/**
 * One page of what agents did in a room, for Progress and Changes: each reply's plan and tool calls, without its text.
 * It pages on its own, so those panels don't depend on which messages are loaded.
 */
export const activityPage = query({
  args: { ...roomArgs, ...messagePageArgs },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return EMPTY_MESSAGE_PAGE
    const page = await readMessagePage(ctx, { timeline: 'room', conversationId: args.conversationId }, args)
    const messages = (await hydrateRemoteMessages(ctx, page.messages)).map(roomMessageView)
    return { ...page, messages: messages.map(({ id, authorKind, createdAt, status, deletedAt, agentPlan, parts }) => ({
      id, authorKind, createdAt, status,
      ...(deletedAt === undefined && (authorKind === 'agent' || authorKind === 'model') ? {
        agentPlan, parts: parts?.filter(part => part.type !== 'text' && part.type !== 'reasoning' && part.type !== 'file'),
      } : {}),
    })) }
  },
})

/** Where a message is, so its page can be opened, and the reply thread it belongs to. Null if it can't be read. */
export const messagePlace = query({
  args: { ...roomArgs, messageId: v.string() },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return null
    const id = ctx.db.normalizeId('conversationMessages', args.messageId)
    const row = id ? await ctx.db.get(id) : null
    if (!row || row.conversationId !== args.conversationId) return null
    return { ...messagePosition(row), threadRootMessageId: row.threadRootMessageId ?? null }
  },
})

/** One message in this room, for permalinks and thread roots outside the loaded window. */
export const message = query({
  args: { ...roomArgs, messageId: v.id('conversationMessages') },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return null
    const row = await ctx.db.get(args.messageId)
    if (!row || row.conversationId !== args.conversationId) return null
    return roomMessageView(await hydrateRemoteMessage(ctx, row))
  },
})

export const activePublicStreams = query({
  args: { ...roomArgs, messageIds: v.array(v.id('conversationMessages')) },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return []
    return await readActivePublicStreams(ctx, args.conversationId, args.messageIds)
  },
})

/** Only live text the reader does not hold yet; see `readActivePublicStreamUpdates`. */
export const activePublicStreamUpdates = query({
  args: {
    ...roomArgs,
    messageIds: v.array(v.id('conversationMessages')),
    cursors: v.array(publicStreamCursorValidator),
  },
  handler: async (ctx, args) => {
    if (!await readableRoom(ctx, args)) return []
    return await readActivePublicStreamUpdates(ctx, args.conversationId, args.messageIds, args.cursors)
  },
})

export const editMessage = mutation({
  args: { ...roomArgs, messageId: v.id('conversationMessages'), content: v.string() },
  handler: async (ctx, args) => await editRoomMessage(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

export const deleteMessage = mutation({
  args: { ...roomArgs, messageId: v.id('conversationMessages') },
  handler: async (ctx, args) => await deleteRoomMessage(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

/**
 * Everything collaborative about one room, live: participants, reactions, pins, the member's saved
 * messages and followed threads in it, and presence. Null when the member cannot read the room, so a
 * removed participant loses the room in every open client.
 */
export const state = query({
  args: roomArgs,
  handler: async (ctx, args) => {
    const room = await readableRoom(ctx, args)
    if (!room) return null
    const proof = { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }
    const [participants, reactions, pins, saved, follows, presence] = await Promise.all([
      listParticipantsFor(ctx, proof),
      listReactionsFor(ctx, proof),
      listPinsFor(ctx, proof),
      listSavedMessagesFor(ctx, { actorUserId: proof.actorUserId, workspaceId: proof.workspaceId, native: true }),
      listThreadFollowsFor(ctx, proof),
      listPresenceFor(ctx, proof),
    ])
    const conversation = room.conversation
    const workspace = conversation.agentId
      ? await ctx.db.query('workspaces').withIndex('by_workspaceId', (q) => q.eq('workspaceId', args.workspaceId)).unique()
      : null
    return {
      currentPrincipalId: room.actor.principalId,
      /** Whether agents here use only the workspace's accounts: others can read it, or it is a workspace automation's thread. */
      usesWorkspaceAccounts: await conversationAudienceIsShared(ctx, conversation._id),
      /**
       * Who can read an agent thread: the workspace (a shared agent thread, which members read and join by replying) or
       * only its participants. Null for any other room.
       */
      audience: conversation.agentId
        ? await isSharedAgentThread(ctx, conversation)
          ? { kind: 'workspace' as const, workspaceName: workspace?.name ?? 'the workspace', startedByPrincipalId: conversation.createdByPrincipalId ?? null }
          : { kind: 'participants' as const }
        : null,
      channel: conversation.conversationType === 'channel'
        ? {
            conversationId: conversation._id,
            workspaceId: args.workspaceId,
            name: conversation.title,
            slug: conversation.channelSlug ?? '',
            topic: conversation.channelTopic,
            visibility: conversation.channelVisibility ?? 'public',
            scope: conversation.scope === 'personal' ? 'personal' as const : 'workspace' as const,
            participantCount: participants.length,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt ?? conversation.lastModified,
          }
        : null,
      participants,
      reactions,
      pins,
      saved: saved.filter(row => row.conversationId === args.conversationId),
      follows,
      presence,
    }
  },
})

const messageArgs = { ...roomArgs, messageId: v.id('conversationMessages') }

export const setReaction = mutation({
  args: { ...messageArgs, emoji: v.string(), enabled: v.boolean() },
  handler: async (ctx, args) => {
    await setReactionFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) })
    return null
  },
})

export const setPinned = mutation({
  args: { ...messageArgs, pinned: v.boolean() },
  handler: async (ctx, args) => await setPinnedFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

export const setSaved = mutation({
  args: { ...messageArgs, saved: v.boolean() },
  handler: async (ctx, args) => await setSavedFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

export const setThreadFollow = mutation({
  args: { ...roomArgs, threadRootMessageId: v.id('conversationMessages'), followed: v.boolean() },
  handler: async (ctx, args) => await setThreadFollowFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

/** The member's own room state: archive, pin, mute level and read position. */
export const updateMyState = mutation({
  args: {
    ...roomArgs,
    archived: v.optional(v.boolean()),
    markRead: v.optional(v.boolean()),
    markUnread: v.optional(v.boolean()),
    pinned: v.optional(v.boolean()),
    readSequence: v.optional(v.number()),
    notificationLevel: v.optional(v.union(v.literal('all'), v.literal('mentions'), v.literal('muted'))),
  },
  handler: async (ctx, args) => {
    const proof = { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }
    // Reading a shared agent thread you have not joined keeps no read state of yours.
    if (await onlyReadsSharedThread(ctx, proof)) return null
    return await updateParticipantStateFor(ctx, proof)
  },
})

export const addParticipant = mutation({
  args: { ...roomArgs, principalId: v.string() },
  handler: async (ctx, args) => await addParticipantFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

export const removeParticipant = mutation({
  args: { ...roomArgs, principalId: v.string() },
  handler: async (ctx, args) => await removeParticipantFor(ctx, { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }),
})

/** Presence heartbeat. Rows expire by `lastSeenAt`; the room state query drops stale ones. */
export const heartbeat = mutation({
  args: {
    ...roomArgs,
    sessionId: v.string(),
    status: v.union(v.literal('online'), v.literal('away'), v.literal('offline')),
    typing: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const proof = { ...args, ...await nativeRoomActor(ctx, args.workspaceId) }
    if (await onlyReadsSharedThread(ctx, proof)) return null
    await upsertPresenceFor(ctx, proof)
    return null
  },
})
