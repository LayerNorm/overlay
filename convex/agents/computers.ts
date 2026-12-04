import { ConvexError, v } from 'convex/values'
import { mutation, type MutationCtx } from '../_generated/server'
import { requireNativeWorkspace } from '../lib/nativeViewer'

/**
 * Settings → Computers (internal/develop/local-computer.md): the person's own computers, which only they can change.
 * Off, no thread or automation may use the computer until they turn it on. Automation agents may use it while nobody
 * is there to ask; every other agent asks the person first.
 */

const MAX_AUTOMATION_AGENTS = 50

async function requireOwnComputer(ctx: MutationCtx, workspaceId: string, environmentId: string) {
  const viewer = await requireNativeWorkspace(ctx, workspaceId)
  const environment = await ctx.db.query('agentEnvironments')
    .withIndex('by_environmentId', q => q.eq('environmentId', environmentId)).unique()
  if (!environment || environment.workspaceId !== workspaceId || environment.approvedByUserId !== viewer.userId
    || environment.revokedAt !== undefined || environment.status === 'revoked') throw new ConvexError('COMPUTER_NOT_FOUND')
  return environment
}

export const setPaused = mutation({
  args: { workspaceId: v.string(), environmentId: v.string(), paused: v.boolean() },
  handler: async (ctx, args) => {
    const environment = await requireOwnComputer(ctx, args.workspaceId, args.environmentId)
    if (args.paused === (environment.pausedAt !== undefined)) return null
    const now = Date.now()
    await ctx.db.patch(environment._id, { pausedAt: args.paused ? now : undefined, updatedAt: now })
    return null
  },
})

export const setAutomationAgents = mutation({
  args: { workspaceId: v.string(), environmentId: v.string(), agentIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const environment = await requireOwnComputer(ctx, args.workspaceId, args.environmentId)
    if (environment.kind !== 'local') throw new ConvexError('COMPUTER_NOT_FOUND')
    const agentIds = [...new Set(args.agentIds)]
    if (agentIds.length > MAX_AUTOMATION_AGENTS || agentIds.some(id => id.length > 200)) throw new ConvexError('INVALID_AGENTS')
    await ctx.db.patch(environment._id, { automationAgentIds: agentIds, updatedAt: Date.now() })
    return null
  },
})
