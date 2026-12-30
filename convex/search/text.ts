import { v } from 'convex/values'
import type { AuthorizationCapability } from '@overlay/authz-contracts'
import type { Doc, Id } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'
import { query } from '../_generated/server'
import { nativePersonalChatScope, requireNativeWorkspace } from '../lib/nativeViewer'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { scopeContextLoader } from '../lib/resourceScope'
import { excerptAround, hasEveryWord, searchWords } from '../lib/threadSearch'
import { isSharedAgentThread } from '../lib/threadAgents'
import { agentScope } from '../../src/shared/agents/agent-scope'
import { THREAD_SEARCH_QUERY_MAX_CHARS } from '../../src/shared/chat/thread-memory'

/** Messages can carry large tool results, so each call reads few and the caller asks for the next page. */
const OWN_PAGE = 25
const ROOMS_PAGE = 20
const MATCHES_PER_ROOM = 3
const TITLE_SCAN = 50
const CHUNK_SCAN = 60
const FILES = 20
const RECENT = 8
const EXCERPT_CHARS = 160
/** The most recent threads other people started with each Workspace agent. */
const SHARED_THREADS_PER_AGENT = 20

type Viewer = Awaited<ReturnType<typeof requireNativeWorkspace>>
type Conversation = Doc<'conversations'>

async function viewerFor(ctx: QueryCtx, workspaceId: string, capability: AuthorizationCapability): Promise<Viewer | null> {
  try {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    await requireNativeCapability(ctx, viewer.userId, capability)
    return viewer
  } catch {
    return null
  }
}

/** Where a conversation opens, or null when the viewer can't read it or has archived it. Remembers what it looked up. */
function placeLoader(ctx: QueryCtx, viewer: Viewer) {
  const places = new Map<string, Promise<Place | null>>()
  return (id: Id<'conversations'>) => {
    let place = places.get(id)
    if (!place) places.set(id, place = placeOf(ctx, viewer, id))
    return place
  }
}

type Place = {
  conversationId: Id<'conversations'>
  title: string
  kind: 'thread' | 'chat' | 'room'
  scope: 'personal' | 'workspace'
  agentId?: string
  agentName?: string
}

async function placeOf(ctx: QueryCtx, viewer: Viewer, id: Id<'conversations'>): Promise<Place | null> {
  const conversation = await ctx.db.get(id)
  if (!conversation || conversation.deletedAt !== undefined || conversation.workspaceId !== viewer.workspaceId
    || conversation.isAutomation) return null
  if ((conversation.conversationType ?? 'personal') === 'personal' && !conversation.agentId) {
    const access = await nativePersonalChatScope(ctx, viewer, conversation)
    if (!access || access.participant?.archivedAt !== undefined) return null
    return { conversationId: id, title: conversation.title, kind: 'chat', scope: conversation.scope ?? 'personal' }
  }
  const participant = await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', q => q.eq('conversationId', id).eq('principalId', viewer.principal.principalId))
    .first()
  if (participant?.archivedAt !== undefined) return null
  if (participant?.status !== 'active' && !await isSharedAgentThread(ctx, conversation)) return null
  if (!conversation.agentId) {
    return { conversationId: id, title: conversation.title, kind: 'room', scope: conversation.scope === 'personal' ? 'personal' : 'workspace' }
  }
  const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', conversation.agentId!)).unique()
  if (!agent || agent.deletedAt !== undefined || agent.archivedAt !== undefined) return null
  return {
    conversationId: id, title: conversation.title, kind: 'thread', scope: agentScope(agent), agentId: agent.agentId, agentName: agent.name,
  }
}

function hit(place: Place, message: Doc<'conversationMessages'>, terms: readonly string[]) {
  return {
    ...place,
    messageId: message._id,
    turnId: message.turnId,
    role: message.role,
    createdAt: message.createdAt,
    excerpt: excerptAround(message.content, terms, EXCERPT_CHARS),
  }
}

const readableMessage = (message: Doc<'conversationMessages'>) => message.deletedAt === undefined && message.status !== 'generating'

/**
 * Text of messages in the threads, chats and rooms the viewer can open, one page at a time; ask again with `cursor`
 * until it is null. `mine` is everything said in threads and chats the viewer started and what they wrote elsewhere.
 * `shared` is everything in rooms, and in agent threads other people started. A page can be empty and still have more
 * after it. Archived and deleted conversations are left out.
 */
export const messages = query({
  args: { workspaceId: v.string(), query: v.string(), source: v.union(v.literal('mine'), v.literal('shared')), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const words = args.query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_CHARS)
    const terms = searchWords(words)
    const viewer = terms.length ? await viewerFor(ctx, args.workspaceId, 'conversations.read') : null
    if (!viewer) return { matches: [], cursor: null }
    const place = placeLoader(ctx, viewer)
    if (args.source === 'mine') {
      const page = await ctx.db.query('conversationMessages')
        .withSearchIndex('search_content', q => q.search('content', words).eq('userId', viewer.userId))
        .paginate({ cursor: args.cursor, numItems: OWN_PAGE })
      const matches = await Promise.all(page.page
        .filter(message => readableMessage(message) && hasEveryWord(message.content, terms))
        .map(async message => {
          const found = await place(message.conversationId)
          return found && hit(found, message, terms)
        }))
      return { matches: matches.filter(match => match !== null), cursor: page.isDone ? null : page.continueCursor }
    }
    const ids = await sharedConversationIds(ctx, viewer)
    const start = Math.max(0, Math.floor(Number(args.cursor ?? 0)) || 0)
    const matches = await Promise.all(ids.slice(start, start + ROOMS_PAGE).map(async id => {
      const found = await place(id)
      if (!found) return []
      const rows = await ctx.db.query('conversationMessages')
        .withSearchIndex('search_content', q => q.search('content', words).eq('conversationId', id)).take(MATCHES_PER_ROOM)
      return rows.filter(message => readableMessage(message) && hasEveryWord(message.content, terms)).map(message => hit(found, message, terms))
    }))
    const next = start + ROOMS_PAGE
    return { matches: matches.flat(), cursor: next < ids.length ? String(next) : null }
  },
})

/** Rooms the viewer is in, and agent threads other people started that they may read, in a stable order. */
async function sharedConversationIds(ctx: QueryCtx, viewer: Viewer): Promise<Id<'conversations'>[]> {
  const participations = await ctx.db.query('conversationParticipants')
    .withIndex('by_workspaceId_principalId_status_archivedAt', q => q.eq('workspaceId', viewer.workspaceId)
      .eq('principalId', viewer.principal.principalId).eq('status', 'active').eq('archivedAt', undefined))
    .collect()
  const joined = (await Promise.all(participations.map(async ({ conversationId }) => {
    const row = await ctx.db.get(conversationId)
    if (!row || (row.conversationType !== 'dm' && row.conversationType !== 'channel')) return null
    // Everything in the viewer's own agent thread is already under their name, unless someone else wrote there too.
    if (row.agentId && row.userId === viewer.userId) {
      const people = await ctx.db.query('conversationParticipants')
        .withIndex('by_conversationId_status', q => q.eq('conversationId', row._id).eq('status', 'active'))
        .filter(q => q.eq(q.field('principalType'), 'human')).take(2)
      if (people.length < 2) return null
    }
    return row
  }))).filter((row): row is Conversation => row !== null)
  const agents = (await ctx.db.query('workspaceAgentDefinitions')
    .withIndex('by_workspaceId', q => q.eq('workspaceId', viewer.workspaceId)).collect())
    .filter(agent => agent.deletedAt === undefined && agent.archivedAt === undefined && agentScope(agent) === 'workspace')
  const others = (await Promise.all(agents.map(agent => ctx.db.query('conversations')
    .withIndex('by_workspaceId_agentId', q => q.eq('workspaceId', viewer.workspaceId).eq('agentId', agent.agentId))
    .order('desc').take(SHARED_THREADS_PER_AGENT)))).flat().filter(row => row.userId !== viewer.userId)
  return [...new Set([...joined, ...others].map(row => row._id))]
}

/** Agent threads whose title matches. Chats and rooms are found by title with `search/browse:mentions`. */
export const threads = query({
  args: { workspaceId: v.string(), query: v.string() },
  handler: async (ctx, args) => {
    const words = args.query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_CHARS)
    const viewer = words ? await viewerFor(ctx, args.workspaceId, 'conversations.read') : null
    if (!viewer) return []
    const place = placeLoader(ctx, viewer)
    const rows = await ctx.db.query('conversations').withSearchIndex('search_title', q => q.search('title', words)
      .eq('workspaceId', viewer.workspaceId).eq('deletedAt', undefined)).take(TITLE_SCAN)
    const found = await Promise.all(rows.filter(row => row.agentId).map(async row => {
      const at = await place(row._id)
      return at && { ...at, lastModified: row.lastModified }
    }))
    return found.filter(row => row !== null)
  },
})

/** Notes and files whose text matches, their own or shared with the workspace, with the best passage of each. */
export const files = query({
  args: { workspaceId: v.string(), query: v.string() },
  handler: async (ctx, args) => {
    const words = args.query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_CHARS)
    const terms = searchWords(words)
    const viewer = terms.length ? await viewerFor(ctx, args.workspaceId, 'files.read') : null
    if (!viewer) return []
    const [own, shared] = await Promise.all([
      ctx.db.query('knowledgeChunks').withSearchIndex('search_text', q => q.search('text', words)
        .eq('userId', viewer.userId).eq('sourceKind', 'file').eq('workspaceId', viewer.workspaceId)).take(CHUNK_SCAN),
      ctx.db.query('knowledgeChunks').withSearchIndex('search_text', q => q.search('text', words)
        .eq('sourceKind', 'file').eq('workspaceId', viewer.workspaceId)).take(CHUNK_SCAN),
    ])
    const best = new Map<string, string>()
    for (const chunk of [...own, ...shared]) {
      if (!best.has(chunk.sourceId) && hasEveryWord(chunk.text, terms)) best.set(chunk.sourceId, chunk.text)
    }
    const scope = scopeContextLoader(ctx, viewer.userId)
    const found = await Promise.all([...best].map(async ([sourceId, text]) => {
      const id = ctx.db.normalizeId('files', sourceId)
      const file = id ? await ctx.db.get(id) : null
      if (!file || file.workspaceId !== viewer.workspaceId || file.deletedAt !== undefined || file.archivedAt !== undefined
        || (file.userId !== viewer.userId && (file.scope !== 'workspace' || !await scope.canRead(file)))) return null
      return {
        id: file._id, name: file.name, kind: file.kind, scope: file.scope ?? 'personal' as const, updatedAt: file.updatedAt,
        excerpt: excerptAround(text, terms, EXCERPT_CHARS),
      }
    }))
    return found.filter(file => file !== null).slice(0, FILES)
  },
})

/** The threads and chats the viewer started that changed last, to go back to before typing anything. */
export const recent = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await viewerFor(ctx, args.workspaceId, 'conversations.read')
    if (!viewer) return []
    const place = placeLoader(ctx, viewer)
    const rows = await ctx.db.query('conversations')
      .withIndex('by_workspaceId_userId_lastModified', q => q.eq('workspaceId', viewer.workspaceId).eq('userId', viewer.userId))
      .order('desc').take(RECENT * 3)
    const found = await Promise.all(rows.map(async row => {
      const at = await place(row._id)
      return at && { ...at, lastModified: row.lastModified }
    }))
    return found.filter(row => row !== null).slice(0, RECENT)
  },
})
