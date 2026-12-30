import { ConvexError, v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalMutation, mutation, query, type QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { requireServerSecret } from '../lib/auth'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { environmentById, isRemoved } from '../lib/connectedComputers'
import { computerPageOpen, COMPUTER_PAGE_WINDOW_MS } from '../../src/shared/agents/your-computers'
import { REMOTE_COMMAND_WAIT_MS } from '../../src/shared/agents/remote-thread'
import { newPrivateThreadId } from '../../src/shared/agents/private-threads'

type Owner = { userId: string; workspaceId: string }
type Turn = Doc<'mcpLocalTurns'>
const device = { workspaceId: v.string(), environmentId: v.string() }
const server = { serverSecret: v.string(), grantId: v.id('mcpGrants'), userId: v.string(), workspaceId: v.string() }
const day = 86_400_000
const owns = (owner: Owner, item: Owner) => item.workspaceId === owner.workspaceId && item.userId === owner.userId
const denied = () => new ConvexError('LOCAL_ACCESS_DENIED')

async function usable(ctx: QueryCtx, grant: Doc<'mcpGrants'>, owner: Owner) {
  return owns(owner, grant) && (grant.access === 'full' || grant.access === 'admin')
    && grant.revokedAt === undefined && (grant.expiresAt === undefined || grant.expiresAt > Date.now())
    && !await ctx.db.query('mcpAgentJoins').withIndex('by_grantId', q => q.eq('grantId', grant._id)).first()
}

async function checkGrant(ctx: QueryCtx, args: Owner & { grantId: Id<'mcpGrants'> }) {
  const grant = await ctx.db.get(args.grantId)
  if (!grant || !await usable(ctx, grant, args)) throw denied()
}

async function computer(ctx: QueryCtx, owner: Owner, environmentId: string) {
  const row = await environmentById(ctx, environmentId)
  if (!row || row.kind !== 'local' || row.workspaceId !== owner.workspaceId || row.approvedByUserId !== owner.userId
    || isRemoved(row) || row.replacedByEnvironmentId || row.status === 'pending') return null
  return row
}

function availability(row: Doc<'agentEnvironments'> | null) {
  if (!row) return 'COMPUTER_NOT_FOUND'
  if (row.pausedAt !== undefined) return 'COMPUTER_OFF'
  return computerPageOpen(row, Date.now()) ? null : 'COMPUTER_OFFLINE'
}

// Settings alone can issue a target. Reconnecting or reauthorizing creates a different target.
export const permissions = query({
  args: device,
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    if (!await computer(ctx, viewer, args.environmentId)) return []
    const grants = await ctx.db.query('mcpGrants').withIndex('by_userId', q => q.eq('userId', viewer.userId)).order('desc').take(100)
    const targets = await ctx.db.query('mcpLocalTargets').withIndex('by_owner', q => q.eq('userId', viewer.userId)
      .eq('workspaceId', args.workspaceId).eq('environmentId', args.environmentId)).collect()
    const visible = new Set(grants.map(grant => grant._id))
    for (const id of new Set(targets.map(target => target.grantId))) {
      if (visible.has(id)) continue
      const older = await ctx.db.get(id)
      if (older) grants.push(older)
    }
    return (await Promise.all(grants.map(async grant => await usable(ctx, grant, viewer) ? {
      id: grant._id, name: grant.clientName, createdAt: grant.createdAt,
      agents: targets.filter(t => t.grantId === grant._id).map(t => t.agentId),
    } : null))).filter(item => item !== null)
  },
})

export const allow = mutation({
  args: { ...device, grantId: v.id('mcpGrants'), agentId: v.string(), enabled: v.boolean() },
  handler: async (ctx, { enabled, ...key }) => {
    const { userId } = await requireNativeWorkspace(ctx, key.workspaceId)
    const owner = { userId, ...key }
    const match = await ctx.db.query('mcpLocalTargets').withIndex('by_grant', q => q.eq('grantId', key.grantId)
      .eq('environmentId', key.environmentId).eq('agentId', key.agentId)).unique()
    if (match && !owns(owner, match)) throw denied()
    if (!enabled) {
      if (match) await ctx.db.delete(match._id)
      return null
    }
    await checkGrant(ctx, owner)
    if (!key.agentId.trim() || key.agentId.length > 200 || !await computer(ctx, owner, key.environmentId)) throw denied()
    if (!match) {
      const targets = await ctx.db.query('mcpLocalTargets').withIndex('by_grant', q => q.eq('grantId', key.grantId)).take(100)
      if (targets.length >= 100) throw new ConvexError('TARGET_LIMIT')
      await ctx.db.insert('mcpLocalTargets', owner)
    }
    return null
  },
})

export const listByServer = query({
  args: server,
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    await checkGrant(ctx, args)
    const targets = await ctx.db.query('mcpLocalTargets').withIndex('by_grant', q => q.eq('grantId', args.grantId)).take(100)
    return await Promise.all(targets.filter(row => owns(args, row)).map(async row => {
      const pc = await computer(ctx, args, row.environmentId)
      return { targetId: row._id, agentId: row.agentId, computer: pc?.name ?? null, unavailable: availability(pc) }
    }))
  },
})

async function requireTarget(ctx: QueryCtx, owner: Owner & { grantId: Id<'mcpGrants'> }, id: Id<'mcpLocalTargets'>) {
  const target = await ctx.db.get(id)
  if (!target || !owns(owner, target) || target.grantId !== owner.grantId) throw denied()
  await checkGrant(ctx, owner)
  return target
}

function status(row: Turn) {
  const elapsed = Date.now() - row.updatedAt
  if (row.status === 'pending' && elapsed >= REMOTE_COMMAND_WAIT_MS) return 'expired'
  if (row.status === 'running' && elapsed >= COMPUTER_PAGE_WINDOW_MS) return 'unknown'
  return row.status
}

async function atCapacity(ctx: QueryCtx, owner: Owner, environmentId: string) {
  const active = (state: 'pending' | 'running', windowMs: number) =>
    ctx.db.query('mcpLocalTurns').withIndex('by_device', q => q.eq('userId', owner.userId).eq('workspaceId', owner.workspaceId)
      .eq('environmentId', environmentId).eq('status', state).gt('updatedAt', Date.now() - windowMs)).take(5)
  const [pending, running] = await Promise.all([
    active('pending', REMOTE_COMMAND_WAIT_MS), active('running', COMPUTER_PAGE_WINDOW_MS),
  ])
  return pending.length + running.length >= 5
}

export const sendByServer = mutation({
  args: { ...server, targetId: v.id('mcpLocalTargets'), requestId: v.string(), message: v.string(),
    previous: v.optional(v.id('mcpLocalTurns')) },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const { userId, workspaceId, targetId, grantId, requestId, message, previous } = args
    const { environmentId } = await requireTarget(ctx, args, targetId)
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(requestId) || !message.trim() || message.length > 8000) throw new ConvexError('INVALID_COMMAND')
    const prior = await ctx.db.query('mcpLocalTurns').withIndex('by_request', q => q.eq('grantId', grantId).eq('requestId', requestId)).unique()
    if (prior) {
      if (prior.targetId !== targetId || prior.message !== message || prior.previous !== previous) throw new ConvexError('REQUEST_CONFLICT')
      return { turnId: prior._id, status: status(prior) }
    }
    const reason = availability(await computer(ctx, args, environmentId))
    if (reason) throw new ConvexError(reason)
    const parent = previous ? await ctx.db.get(previous) : null
    if (previous && (!parent || parent.targetId !== targetId || parent.status !== 'done' || parent._creationTime <= Date.now() - day)) throw denied()
    if (parent) {
      const cutoff = Date.now() - REMOTE_COMMAND_WAIT_MS
      const latest = await ctx.db.query('mcpLocalTurns').withIndex('by_thread', q => q.eq('threadId', parent.threadId))
        .filter(q => q.or(q.neq(q.field('status'), 'pending'), q.gt(q.field('updatedAt'), cutoff))).order('desc').first()
      if (latest?._id !== parent._id) throw new ConvexError('STALE_TURN')
    }
    if (await atCapacity(ctx, args, environmentId)) throw new ConvexError('COMPUTER_BUSY')
    const turnId = await ctx.db.insert('mcpLocalTurns', {
      userId, workspaceId, targetId, grantId, requestId, message, previous, environmentId,
      threadId: parent?.threadId ?? newPrivateThreadId(), updatedAt: Date.now(), status: 'pending',
    })
    return { turnId, status: 'pending' }
  },
})

export const readByServer = query({
  args: { ...server, turnId: v.id('mcpLocalTurns') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const row = await ctx.db.get(args.turnId)
    if (!row || row.grantId !== args.grantId || !owns(args, row) || row._creationTime <= Date.now() - day) throw denied()
    await requireTarget(ctx, args, row.targetId)
    return { turnId: row._id, status: status(row), result: row.result ?? null }
  },
})

export const waiting = query({
  args: device,
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const rows = await ctx.db.query('mcpLocalTurns').withIndex('by_device', q => q.eq('userId', viewer.userId)
      .eq('workspaceId', args.workspaceId).eq('environmentId', args.environmentId).eq('status', 'pending')).order('desc').take(5)
    const commands = []
    for (const row of rows) {
      const target = await ctx.db.get(row.targetId)
      if (target && status(row) === 'pending') commands.push({
        id: row._id, agentId: target.agentId, localThreadId: row.threadId, create: !row.previous,
        status: 'pending' as const, input: { kind: 'message' as const, id: row._id, text: row.message },
      })
    }
    return commands
  },
})

const turn = { ...device, turnId: v.id('mcpLocalTurns') }
async function ownedTurn(ctx: QueryCtx, args: { workspaceId: string; environmentId: string; turnId: Id<'mcpLocalTurns'> }) {
  const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
  const row = await ctx.db.get(args.turnId)
  if (!row || !owns(viewer, row) || row.environmentId !== args.environmentId) throw denied()
  return row
}

export const claim = mutation({
  args: turn,
  handler: async (ctx, args) => {
    const row = await ownedTurn(ctx, args)
    if (status(row) !== 'pending') return false
    await requireTarget(ctx, row, row.targetId)
    const reason = availability(await computer(ctx, row, row.environmentId))
    await ctx.db.patch(row._id, { status: reason ? 'failed' : 'running', result: reason ?? undefined, updatedAt: Date.now() })
    return !reason
  },
})

export const report = mutation({
  args: { ...turn, outcome: v.optional(v.union(v.literal('failed'), v.literal('done'))), result: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ownedTurn(ctx, args)
    if (row.status !== 'running') return null
    await requireTarget(ctx, row, row.targetId)
    await ctx.db.patch(row._id, { updatedAt: Date.now(), ...(args.outcome ? { status: args.outcome, result: args.result?.slice(0, 16000) } : {}) })
    return null
  },
})

export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db.query('mcpLocalTurns').withIndex('by_creation_time', q => q.lt('_creationTime', Date.now() - day)).take(100)
    for (const row of old) await ctx.db.delete(row._id)
    if (old.length === 100) await ctx.scheduler.runAfter(0, internal.mcp.localTurns.cleanup, {})
  },
})
