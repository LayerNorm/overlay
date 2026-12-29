import { paginationOptsValidator } from 'convex/server'
import { v } from 'convex/values'
import { query, type QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { visibleRow } from '../agents/directory'
import { agentIdFromMemoryOwnerId, agentMemoryOwnerId } from '../../src/shared/agents/agent-memory'
import { memoriesToClientListRows } from '../../src/shared/knowledge/memory-display-segments'

type Viewer = Awaited<ReturnType<typeof requireNativeWorkspace>>
type Attribution = { email?: string; name: string; principalId?: string }

const MEMORY_LIST_LIMIT = 100

/** Who wrote a memory, as this viewer may know them: active members, and agents the viewer can see. */
async function attributionFor(ctx: QueryCtx, viewer: Viewer, ownerId: string): Promise<Attribution | null> {
  const agentId = agentIdFromMemoryOwnerId(ownerId)
  if (agentId) {
    const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', agentId)).unique()
    const visible = await visibleRow(ctx, agent, viewer)
    return visible ? { name: visible.name, principalId: visible.principalId } : null
  }
  const principal = await ctx.db.query('workspacePrincipals')
    .withIndex('by_workspaceId_userId', q => q.eq('workspaceId', viewer.workspaceId).eq('userId', ownerId)).unique()
  if (!principal || principal.type !== 'human' || principal.archivedAt !== undefined) return null
  const membership = await ctx.db.query('workspaceMemberships')
    .withIndex('by_workspaceId_principalId', q => q.eq('workspaceId', viewer.workspaceId).eq('principalId', principal.principalId)).unique()
  if (membership?.status !== 'active') return null
  return { email: principal.email, name: principal.displayNameOverride ?? principal.displayName, principalId: principal.principalId }
}

/** The memory owner id behind a member or agent principal in this workspace, or null when there is none to show. */
async function ownerIdForPrincipal(ctx: QueryCtx, viewer: Viewer, principalId: string): Promise<string | null> {
  const principal = await ctx.db.query('workspacePrincipals').withIndex('by_principalId', q => q.eq('principalId', principalId)).unique()
  if (!principal || principal.workspaceId !== viewer.workspaceId) return null
  if (principal.type === 'human') return principal.userId ?? null
  if (principal.type !== 'agent' || !principal.agentId) return null
  const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', principal.agentId!)).unique()
  return await visibleRow(ctx, agent, viewer) ? agentMemoryOwnerId(principal.agentId) : null
}

/**
 * The workspace's memories, live, newest first: everyone's shared memories plus the viewer's own owner-only ones,
 * optionally narrowed to one member or agent. Null when the viewer is not an active member.
 */
export const list = query({
  args: { workspaceId: v.string(), ownerPrincipalId: v.optional(v.string()) },
  handler: async (ctx, { workspaceId, ownerPrincipalId }) => {
    let viewer: Viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    let rows: Doc<'memories'>[]
    if (ownerPrincipalId) {
      const ownerId = await ownerIdForPrincipal(ctx, viewer, ownerPrincipalId)
      if (!ownerId) return []
      rows = await ctx.db.query('memories')
        .withIndex('by_workspaceId_userId', q => q.eq('workspaceId', workspaceId).eq('userId', ownerId))
        .order('desc').take(MEMORY_LIST_LIMIT)
    } else {
      rows = await ctx.db.query('memories')
        .withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId))
        .order('desc').take(MEMORY_LIST_LIMIT)
    }
    const visible = rows.filter(memory => !memory.deletedAt && (memory.visibility !== 'owner' || memory.userId === viewer.userId))
    const attributions = new Map<string, Attribution>()
    for (const ownerId of new Set(visible.map(memory => memory.userId))) {
      const attribution = await attributionFor(ctx, viewer, ownerId)
      if (attribution) attributions.set(ownerId, attribution)
    }
    return memoriesToClientListRows(
      visible.map(memory => ({ ...memory, updatedAt: memory.updatedAt ?? memory.createdAt })),
      { attributionsByUserId: attributions, viewerUserId: viewer.userId },
    )
  },
})

const TOPIC = v.union(v.literal('fact'), v.literal('preference'), v.literal('project'), v.literal('decision'))
type Topic = 'fact' | 'preference' | 'project' | 'decision'
/** Counting reads every memory, so very large collections show as "2,000+". */
const COUNT_LIMIT = 2_000

/** The four topics people see. What an agent was told about how to behave is a preference; untyped ones are about the person. */
const topicOf = (type: Doc<'memories'>['type']): Topic => type === 'agent' ? 'preference' : type ?? 'fact'

/** What a row of the page shows about each memory. */
async function describe(ctx: QueryCtx, viewer: Viewer, memories: Doc<'memories'>[]) {
  const attributions = new Map<string, Attribution | null>(), titles = new Map<string, string | null>()
  const rows = []
  for (const memory of memories) {
    if (!attributions.has(memory.userId)) attributions.set(memory.userId, await attributionFor(ctx, viewer, memory.userId))
    const mine = memory.userId === viewer.userId, agent = agentIdFromMemoryOwnerId(memory.userId) !== null
    if (mine && memory.conversationId && !titles.has(memory.conversationId)) {
      const id = ctx.db.normalizeId('conversations', memory.conversationId)
      const chat = id ? await ctx.db.get(id) : null
      titles.set(memory.conversationId, chat && !chat.deletedAt && chat.userId === viewer.userId ? chat.title : null)
    }
    const owner = attributions.get(memory.userId)
    rows.push({
      memoryId: memory._id, content: memory.content, topic: topicOf(memory.type), createdAt: memory.createdAt,
      mine, canDelete: mine || (agent && Boolean(owner)), isPrivate: memory.visibility === 'owner',
      ownerName: owner?.name ?? (mine ? 'You' : 'Former member'), ownerPrincipalId: owner?.principalId ?? null, byAgent: agent,
      source: memory.source, importedFrom: memory.importedFrom ?? null,
      chatTitle: mine && memory.conversationId ? titles.get(memory.conversationId) ?? null : null,
    })
  }
  return rows
}

/** Memories this viewer may see, a page at a time, newest first; or the best matches for `search`. */
export const page = query({
  args: {
    workspaceId: v.string(), ownerPrincipalId: v.optional(v.string()),
    /** Only the viewer's own. */
    mine: v.optional(v.boolean()),
    topic: v.optional(TOPIC), search: v.optional(v.string()),
    /** Only what one import added. */
    importId: v.optional(v.id('memoryImports')),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { workspaceId, ownerPrincipalId, mine, topic, search, importId, paginationOpts }) => {
    const none = { page: [], isDone: true, continueCursor: '' }
    let viewer: Viewer
    try { viewer = await requireNativeWorkspace(ctx, workspaceId) } catch { return none }
    const ownerId = mine ? viewer.userId : ownerPrincipalId ? await ownerIdForPrincipal(ctx, viewer, ownerPrincipalId) : undefined
    if (ownerId === null) return none
    const words = search?.trim()
    const rows = words
      ? ctx.db.query('memories').withSearchIndex('search_content', q => {
        const match = q.search('content', words).eq('workspaceId', workspaceId)
        return ownerId ? match.eq('userId', ownerId) : match
      })
      : importId ? ctx.db.query('memories').withIndex('by_importId', q => q.eq('importId', importId)).order('desc')
        : ownerId ? ctx.db.query('memories').withIndex('by_workspaceId_userId', q => q.eq('workspaceId', workspaceId).eq('userId', ownerId)).order('desc')
          : ctx.db.query('memories').withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId)).order('desc')
    const result = await rows.filter(q => q.and(
      q.eq(q.field('workspaceId'), workspaceId), q.eq(q.field('deletedAt'), undefined), q.eq(q.field('supersededAt'), undefined),
      q.or(q.neq(q.field('visibility'), 'owner'), q.eq(q.field('userId'), viewer.userId)),
      ...(topic === 'fact' ? [q.or(q.eq(q.field('type'), 'fact'), q.eq(q.field('type'), undefined))]
        : topic === 'preference' ? [q.or(q.eq(q.field('type'), 'preference'), q.eq(q.field('type'), 'agent'))]
          : topic ? [q.eq(q.field('type'), topic)] : []),
    )).paginate({ ...paginationOpts, maximumRowsRead: 4_000 })

    return { ...result, page: await describe(ctx, viewer, result.page) }
  },
})

/** One memory, for a link to it. Null when it is gone or the viewer may not see it. */
export const one = query({
  args: { workspaceId: v.string(), memoryId: v.string() },
  handler: async (ctx, { workspaceId, memoryId }) => {
    let viewer: Viewer
    try { viewer = await requireNativeWorkspace(ctx, workspaceId) } catch { return null }
    const id = ctx.db.normalizeId('memories', memoryId)
    const memory = id ? await ctx.db.get(id) : null
    if (!memory || memory.workspaceId !== workspaceId || memory.deletedAt || memory.supersededAt) return null
    if (memory.visibility === 'owner' && memory.userId !== viewer.userId) return null
    return (await describe(ctx, viewer, [memory]))[0]!
  },
})

/** How many memories this viewer may see, by topic. Null without access. */
export const counts = query({
  args: { workspaceId: v.string(), ownerPrincipalId: v.optional(v.string()), mine: v.optional(v.boolean()) },
  handler: async (ctx, { workspaceId, ownerPrincipalId, mine }) => {
    let viewer: Viewer
    try { viewer = await requireNativeWorkspace(ctx, workspaceId) } catch { return null }
    const totals = { all: 0, fact: 0, preference: 0, project: 0, decision: 0, more: false }
    const ownerId = mine ? viewer.userId : ownerPrincipalId ? await ownerIdForPrincipal(ctx, viewer, ownerPrincipalId) : undefined
    if (ownerId === null) return totals
    const rows = ownerId
      ? ctx.db.query('memories').withIndex('by_workspaceId_userId', q => q.eq('workspaceId', workspaceId).eq('userId', ownerId)).filter(q =>
        q.and(q.eq(q.field('deletedAt'), undefined), q.eq(q.field('supersededAt'), undefined)))
      : ctx.db.query('memories').withIndex('by_workspaceId_live', q => q.eq('workspaceId', workspaceId).eq('deletedAt', undefined).eq('supersededAt', undefined))
    for (const memory of await rows.take(COUNT_LIMIT + 1)) {
      if (memory.visibility === 'owner' && memory.userId !== viewer.userId) continue
      if (totals.all === COUNT_LIMIT) { totals.more = true; break }
      totals.all++
      totals[topicOf(memory.type)]++
    }
    return totals
  },
})
