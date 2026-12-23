import { ConvexError, v } from 'convex/values'
import { mutation, query } from '../_generated/server'
import type { QueryCtx } from '../_generated/server'
import { requireServerSecret } from '../lib/auth'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { activeMember } from './slack'

const workspace = { workspaceId: v.string() }
const member = (ctx: Pick<QueryCtx, 'db'>, workspaceId: string, userId: string) =>
  ctx.db.query('teamsLinks').withIndex('by_member', q => q.eq('workspaceId', workspaceId).eq('userId', userId)).unique()
const identity = (ctx: Pick<QueryCtx, 'db'>, teamId: string, aadId: string) =>
  ctx.db.query('teamsLinks').withIndex('by_identity', q => q.eq('teamId', teamId).eq('aadId', aadId)).unique()

export const status = query({
  args: workspace,
  handler: async (ctx, { workspaceId }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    const own = await member(ctx, workspaceId, viewer.userId)
    const manage = ['owner', 'admin'].includes(viewer.membership.role)
    const links = manage ? await ctx.db.query('teamsLinks').withIndex('by_member', q => q.eq('workspaceId', workspaceId)).collect() : []
    return { linked: !!own, blocked: !!own?.blocked, people: await Promise.all(links.map(async link => ({
      userId: link.userId, blocked: link.blocked,
      name: (await activeMember(ctx, workspaceId, link.userId))?.principal.displayName ?? link.userId,
    }))) }
  },
})

// Only the verified Teams webhook issues these short-lived, workspace-bound challenges.
export const link = mutation({
  args: { ...workspace, code: v.string() },
  handler: async (ctx, { workspaceId, code }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    if (!/^[a-f0-9]{32}$/.test(code)) throw new ConvexError('INVALID_CODE')
    const challenge = await ctx.db.query('slackChatState').withIndex('by_key', q => q.eq('key', 'teams:link:' + code)).unique()
    if (!challenge?.expiresAt || challenge.expiresAt <= Date.now() || challenge.value.workspaceId !== workspaceId) throw new ConvexError('INVALID_CODE')
    const { teamId, aadId } = challenge.value as { teamId: string; aadId: string }
    if (await identity(ctx, teamId, aadId) || await member(ctx, workspaceId, viewer.userId)) throw new ConvexError('ALREADY_LINKED')
    await ctx.db.delete(challenge._id)
    await ctx.db.insert('teamsLinks', { workspaceId, teamId, aadId, userId: viewer.userId, blocked: false, createdAt: Date.now() })
  },
})

export const unlink = mutation({
  args: workspace,
  handler: async (ctx, { workspaceId }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    const own = await member(ctx, workspaceId, viewer.userId)
    if (own && !own.blocked) await ctx.db.delete(own._id)
  },
})

export const setBlocked = mutation({
  args: { ...workspace, userId: v.string(), blocked: v.boolean() },
  handler: async (ctx, { workspaceId, userId, blocked }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    if (!['owner', 'admin'].includes(viewer.membership.role)) throw new ConvexError('FORBIDDEN')
    const link = await member(ctx, workspaceId, userId)
    if (link) await ctx.db.patch(link._id, { blocked })
  },
})

export const resolveRequesterByServer = query({
  args: { serverSecret: v.string(), teamId: v.string(), slackUserId: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const link = await identity(ctx, args.teamId, args.slackUserId)
    if (!link || link.blocked) return null
    const active = await activeMember(ctx, link.workspaceId, link.userId)
    return active ? { workspaceId: link.workspaceId, userId: link.userId, principalId: active.principal.principalId, allowed: true } : null
  },
})

export const linkForUserByServer = query({
  args: { ...workspace, serverSecret: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const link = await member(ctx, args.workspaceId, args.userId)
    if (!link || link.blocked || !await activeMember(ctx, args.workspaceId, args.userId)) return null
    return { teamId: link.teamId, slackUserId: link.aadId }
  },
})
