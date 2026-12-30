import { v } from 'convex/values'
import { query } from '../_generated/server'
import type { QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { nativePersonalChatScope, requireNativeWorkspace } from '../lib/nativeViewer'
import { readMessageContent } from '../lib/remoteMessageText'
import { messagePreviewText } from '../../src/shared/chat/message-preview'
import { nativeRoomActor, otherParticipantPrincipalIds, otherParticipantTypes, principalIdentity, requireConversationRead } from './directMessages'

/** Upper bound on one person's active room memberships read per call; far above any real sidebar. */
const MAX_PARTICIPATIONS = 5000
const DEFAULT_PAGE = 50
const MAX_PAGE = 500

/**
 * The channels and direct messages the viewer takes part in and has not archived, pinned ones first and then newest activity first, live: a new
 * message, a rename, a new room, joining, leaving or archiving updates every sidebar at once. Agent threads and
 * automation chats are excluded (they live under their agent); personal AI chats come from the personal chat list.
 * Every membership is read and sorted before the page is cut, so a newly active room is never crowded out; `limit`
 * grows as the sidebar asks for more, and `hasMore` says whether older rooms remain. Null without workspace access.
 * Workspace mode lists workspace rooms and Personal mode the viewer's personal channels, never both.
 */
export const list = query({
  args: {
    workspaceId: v.string(),
    kind: v.union(v.literal('dm'), v.literal('channel'), v.literal('all')),
    /** Workspace rooms by default; `personal` lists the viewer's personal channels (Personal mode). */
    scope: v.optional(v.union(v.literal('personal'), v.literal('workspace'))),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { workspaceId, kind, scope = 'workspace', limit }) => {
    const pageSize = Math.max(1, Math.min(MAX_PAGE, Math.floor(limit ?? DEFAULT_PAGE)))
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    const participations = await ctx.db.query('conversationParticipants')
      .withIndex('by_workspaceId_principalId_status_archivedAt', q =>
        q.eq('workspaceId', workspaceId).eq('principalId', viewer.principal.principalId).eq('status', 'active').eq('archivedAt', undefined))
      .take(MAX_PARTICIPATIONS)
    const conversations = await Promise.all(participations.map(row => ctx.db.get(row.conversationId)))
    const mine = new Map(participations.map(row => [row.conversationId, row]))
    const rooms = conversations
      .filter(conversation => conversation !== null)
      .filter(conversation => {
        const type = conversation.conversationType
        return conversation.workspaceId === workspaceId && !conversation.deletedAt && !conversation.isAutomation && !conversation.agentId
          && (type === 'dm' || type === 'channel') && (kind === 'all' || type === kind)
          && (conversation.scope === 'personal') === (scope === 'personal')
      })
      .sort((left, right) => (mine.get(right._id)?.pinnedAt ?? 0) - (mine.get(left._id)?.pinnedAt ?? 0) || right.lastModified - left.lastModified)
    const page = await Promise.all(rooms.slice(0, pageSize).map(async conversation => ({
      _id: conversation._id,
      title: conversation.title,
      lastModified: conversation.lastModified,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt ?? conversation.lastModified,
      conversationType: conversation.conversationType as 'dm' | 'channel',
      scope: conversation.scope,
      workspaceId,
      pinnedAt: mine.get(conversation._id)?.pinnedAt,
      muted: mine.get(conversation._id)?.notificationLevel === 'muted',
      unread: mine.get(conversation._id)?.markedUnreadAt !== undefined,
      otherParticipantTypes: await otherParticipantTypes(ctx, conversation._id, viewer.principal.principalId),
      ...(conversation.conversationType === 'dm'
        ? { otherParticipantPrincipalIds: await otherParticipantPrincipalIds(ctx, conversation._id, viewer.principal.principalId) }
        : {}),
      ...(conversation.externalPlatform ? { externalPlatform: conversation.externalPlatform } : {}),
    })))
    return { rooms: page, hasMore: rooms.length > pageSize }
  },
})

const PREVIEW_IDS = 60
/** Recent messages read to find one that isn't deleted or empty. */
const PREVIEW_SCAN = 5
const PREVIEW_CHARS = 4_000
/** Unread messages counted before the badge stops growing. */
const UNREAD_MAX = 20

/** People and agents shown as a direct message's picture. */
const PREVIEW_FACES = 3

/** Who else is in a direct message, for its picture, and who wrote the last message when it wasn't the viewer. */
async function previewPeople(ctx: QueryCtx, conversation: Doc<'conversations'>, me: string, authorPrincipalId: string | undefined) {
  if (conversation.agentId || (conversation.conversationType ?? 'personal') === 'personal') return { others: [] }
  const identity = async (principalId: string) => {
    const person = await principalIdentity(ctx, { principalId, workspaceId: conversation.workspaceId! })
    return person && { principalId, name: person.displayName ?? '', ...(person.photoUrl ? { photoUrl: person.photoUrl } : {}) }
  }
  const ids = conversation.conversationType === 'dm' ? await otherParticipantPrincipalIds(ctx, conversation._id, me, PREVIEW_FACES) : []
  const [others, author] = await Promise.all([
    Promise.all(ids.map(identity)),
    authorPrincipalId && authorPrincipalId !== me ? identity(authorPrincipalId) : null,
  ])
  return { others: others.filter(person => person !== null), ...(author ? { authorName: author.name } : {}) }
}

/** A conversation the viewer may read, with their place in it. Null otherwise. */
async function previewAccess(ctx: QueryCtx, viewer: Awaited<ReturnType<typeof requireNativeWorkspace>>, rawId: string) {
  const id = ctx.db.normalizeId('conversations', rawId)
  const conversation = id ? await ctx.db.get(id) : null
  if (!conversation || conversation.deletedAt) return null
  if ((conversation.conversationType ?? 'personal') === 'personal') {
    const access = await nativePersonalChatScope(ctx, viewer, conversation)
    return access && { conversation, participant: access.participant }
  }
  try {
    await requireConversationRead(ctx, { ...await nativeRoomActor(ctx, viewer.workspaceId), conversationId: conversation._id })
  } catch (error) {
    if (error instanceof Error && error.message === 'CONVERSATION_ACCESS_DENIED') return null
    throw error
  }
  const participant = await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', q => q.eq('conversationId', conversation._id).eq('principalId', viewer.principal.principalId))
    .unique()
  return { conversation, participant }
}

async function previewOf(ctx: QueryCtx, message: Doc<'conversationMessages'>): Promise<string> {
  // An agent's last piece of text is its answer; the ones before it narrate the work.
  const last = message.parts?.findLast(part => part.type === 'text' && 'text' in part && Boolean(part.text?.trim()))
  const text = last && 'text' in last && last.text ? last.text.slice(0, PREVIEW_CHARS) : await readMessageContent(ctx, message, PREVIEW_CHARS)
  return messagePreviewText(text) || (message.parts?.some(part => part.type === 'file') ? 'Photo' : '')
}

/**
 * The last message, its time and how many are unread for each of these conversations, for the phone's lists: agent
 * threads, rooms and the viewer's own chats alike. Ones the viewer can't read are left out.
 */
export const previews = query({
  args: { workspaceId: v.string(), conversationIds: v.array(v.string()) },
  handler: async (ctx, { workspaceId, conversationIds }) => {
    let viewer: Awaited<ReturnType<typeof requireNativeWorkspace>>
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    const me = viewer.principal.principalId
    const rows = await Promise.all([...new Set(conversationIds)].slice(0, PREVIEW_IDS).map(async rawId => {
      const access = await previewAccess(ctx, viewer, rawId)
      if (!access) return null
      const { conversation, participant } = access
      const timeline = () => ctx.db.query('conversationMessages')
      const recent = await timeline().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
        .eq('conversationId', conversation._id).eq('threadRootMessageId', undefined)).order('desc').take(PREVIEW_SCAN)
      const latest = recent.find(message => message.deletedAt === undefined)
      const isMine = (message: Doc<'conversationMessages'>) => message.role === 'user'
        && (message.authorPrincipalId === undefined ? message.userId === viewer.userId : message.authorPrincipalId === me)
      const readAt = participant?.lastReadAt
      const later = readAt === undefined ? [] : await timeline()
        .withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
          .eq('conversationId', conversation._id).eq('threadRootMessageId', undefined).gt('createdAt', readAt))
        .take(UNREAD_MAX)
      const unread = later.filter(message => message.deletedAt === undefined && message.status !== 'generating' && !isMine(message)).length
      return {
        conversationId: conversation._id as string,
        title: conversation.title,
        text: latest ? await previewOf(ctx, latest) : '',
        at: latest?.createdAt ?? conversation.lastModified,
        mine: latest ? isMine(latest) : false,
        authorPrincipalId: latest?.authorPrincipalId,
        ...await previewPeople(ctx, conversation, me, latest?.authorPrincipalId),
        working: latest?.status === 'generating',
        unread: Math.max(unread, participant?.markedUnreadAt ? 1 : 0),
      }
    }))
    return rows.filter(row => row !== null)
  },
})
