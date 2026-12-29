import { ConvexError, v } from 'convex/values'
import { internal } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import { mutation, type MutationCtx } from '../_generated/server'
import { visibleRow } from '../agents/directory'
import { workspacePlanTierFor } from '../billing/planTier'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { agentIdFromMemoryOwnerId } from '../../src/shared/agents/agent-memory'
import { FREE_PLAN_MEMORY_LIMIT } from '../../src/shared/billing/billing-pricing'
import { memoryContentKey } from '../../src/shared/knowledge/memory-import'

/** Settings → Memories: changing the words, deleting, and taking a delete back. */

const MAX_AT_ONCE = 200
const MAX_CHARS = 20_000
const args = { workspaceId: v.string(), memoryIds: v.array(v.id('memories')) }

/** The ones this person may delete: their own, and those of agents they can see. */
async function deletable(ctx: MutationCtx, workspaceId: string, memoryIds: Id<'memories'>[]): Promise<Doc<'memories'>[]> {
  const viewer = await requireNativeWorkspace(ctx, workspaceId)
  await requireNativeCapability(ctx, viewer.userId, 'memory.use')
  if (memoryIds.length > MAX_AT_ONCE) throw new Error('TOO_MANY_MEMORIES')
  const agents = new Map<string, boolean>()
  const rows: Doc<'memories'>[] = []
  for (const id of new Set(memoryIds)) {
    const memory = await ctx.db.get(id)
    if (!memory || memory.workspaceId !== workspaceId) continue
    const agentId = agentIdFromMemoryOwnerId(memory.userId)
    if (agentId && !agents.has(agentId)) {
      const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', agentId)).unique()
      agents.set(agentId, Boolean(await visibleRow(ctx, agent, viewer)))
    }
    if (agentId ? agents.get(agentId) : memory.userId === viewer.userId) rows.push(memory)
  }
  return rows
}

/** Changes the words of the person's own memory. */
export const edit = mutation({
  args: { workspaceId: v.string(), memoryId: v.id('memories'), content: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, memoryId, content }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    await requireNativeCapability(ctx, viewer.userId, 'memory.use')
    const memory = await ctx.db.get(memoryId), text = content.trim()
    if (!memory || memory.deletedAt || memory.workspaceId !== workspaceId || memory.userId !== viewer.userId) throw new ConvexError('NOT_FOUND')
    if (!text || text.length > MAX_CHARS) throw new ConvexError('INVALID_MEMORY')
    if (text === memory.content) return null
    const now = Date.now()
    await ctx.db.patch(memoryId, { content: text, contentKey: memoryContentKey(text), updatedAt: now })
    await ctx.scheduler.runAfter(0, internal.knowledge.knowledge.reindexMemoryInternal, { memoryId, again: `edit:${now}` })
    return null
  },
})

/** Returns the ids it deleted, so the same ones can be restored. */
export const removeMany = mutation({
  args,
  returns: v.array(v.id('memories')),
  handler: async (ctx, { workspaceId, memoryIds }) => {
    const rows = (await deletable(ctx, workspaceId, memoryIds)).filter(memory => !memory.deletedAt)
    const now = Date.now()
    for (const memory of rows) {
      await ctx.runMutation(internal.knowledge.knowledge.purgeKnowledgeSource, { sourceKind: 'memory', sourceId: memory._id, userId: memory.userId })
      await ctx.db.patch(memory._id, { deletedAt: now, updatedAt: now })
    }
    return rows.map(memory => memory._id)
  },
})

/** Brings back memories deleted moments ago, as far as the Free plan has room. */
export const restoreMany = mutation({
  args,
  returns: v.number(),
  handler: async (ctx, { workspaceId, memoryIds }) => {
    let rows = (await deletable(ctx, workspaceId, memoryIds)).filter(memory => memory.deletedAt)
    if (await workspacePlanTierFor(ctx, workspaceId) === 'free') {
      const live = await ctx.db.query('memories')
        .withIndex('by_workspaceId_live', q => q.eq('workspaceId', workspaceId).eq('deletedAt', undefined).eq('supersededAt', undefined))
        .take(FREE_PLAN_MEMORY_LIMIT)
      rows = rows.slice(0, FREE_PLAN_MEMORY_LIMIT - live.length)
    }
    const now = Date.now()
    for (const memory of rows) {
      await ctx.db.patch(memory._id, { deletedAt: undefined, updatedAt: now })
      await ctx.scheduler.runAfter(0, internal.knowledge.knowledge.reindexMemoryInternal, { memoryId: memory._id, again: `restore:${now}` })
    }
    return rows.length
  },
})
