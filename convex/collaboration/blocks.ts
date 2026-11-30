import { v } from 'convex/values'
import { mutation, query } from '../_generated/server'
import type { QueryCtx } from '../_generated/server'
import { nativeRoomActor, requireActor, resolvedPrincipalName } from './directMessages'

/** People the signed-in member has blocked in this workspace. Nobody else can read this list. */
export const list = query({
  args: { workspaceId: v.string() },
  returns: v.array(v.object({ principalId: v.string(), displayName: v.string() })),
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx, await nativeRoomActor(ctx, args.workspaceId))
    const rows = await ctx.db.query('workspaceMemberBlocks')
      .withIndex('by_workspaceId_blocker_blocked', q => q
        .eq('workspaceId', args.workspaceId).eq('blockerPrincipalId', actor.principalId))
      .collect()
    return await Promise.all(rows.map(async row => {
      const principal = await findPrincipal(ctx, args.workspaceId, row.blockedPrincipalId)
      return {
        principalId: row.blockedPrincipalId,
        displayName: principal ? await resolvedPrincipalName(ctx, principal) : 'Former member',
      }
    }))
  },
})

export const setBlocked = mutation({
  args: { workspaceId: v.string(), principalId: v.string(), blocked: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx, await nativeRoomActor(ctx, args.workspaceId))
    const existing = await ctx.db.query('workspaceMemberBlocks')
      .withIndex('by_workspaceId_blocker_blocked', q => q
        .eq('workspaceId', args.workspaceId)
        .eq('blockerPrincipalId', actor.principalId)
        .eq('blockedPrincipalId', args.principalId))
      .unique()
    if (!args.blocked) {
      if (existing) await ctx.db.delete(existing._id)
      return null
    }
    if (existing) return null
    const principal = await findPrincipal(ctx, args.workspaceId, args.principalId)
    if (!principal || principal.type !== 'human' || principal.principalId === actor.principalId) {
      throw new Error('Only another person in this workspace can be blocked')
    }
    await ctx.db.insert('workspaceMemberBlocks', {
      workspaceId: args.workspaceId,
      blockerPrincipalId: actor.principalId,
      blockedPrincipalId: principal.principalId,
      createdAt: Date.now(),
    })
    return null
  },
})

async function findPrincipal(ctx: Pick<QueryCtx, 'db'>, workspaceId: string, principalId: string) {
  const principal = await ctx.db.query('workspacePrincipals')
    .withIndex('by_principalId', q => q.eq('principalId', principalId))
    .unique()
  return principal?.workspaceId === workspaceId ? principal : null
}
