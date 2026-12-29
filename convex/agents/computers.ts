import { ConvexError, v } from 'convex/values'
import { mutation, query, type MutationCtx } from '../_generated/server'
import { computerPageOpen } from '../../src/shared/agents/your-computers'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { environmentById, isRemoved, revokeEnvironment } from '../lib/connectedComputers'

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

const MAX_ROWS = 50
const MARK = /^[a-f0-9]{64}$/

/**
 * Removes the person's own computer, with every connection it left behind and Chrome on it. Nothing on the computer
 * is deleted. It never connects by itself again; its owner connects it from Overlay there.
 */
export const remove = mutation({
  args: { workspaceId: v.string(), environmentIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    if (args.environmentIds.length === 0 || args.environmentIds.length > MAX_ROWS) throw new ConvexError('INVALID_COMPUTERS')
    const now = Date.now()
    for (const environmentId of new Set(args.environmentIds)) {
      const environment = await environmentById(ctx, environmentId)
      if (!environment || environment.workspaceId !== args.workspaceId || environment.approvedByUserId !== viewer.userId) {
        throw new ConvexError('COMPUTER_NOT_FOUND')
      }
      if (!isRemoved(environment)) await revokeEnvironment(ctx, environment, now)
    }
    return null
  },
})

/**
 * Whether the connection the desktop app holds can move to the workspace on screen: its owner's automations and tool
 * calls in progress keep it where it is. A connection that isn't the viewer's, or was removed, holds nothing.
 */
export const canMoveConnection = query({
  args: { environmentId: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return false
    const environment = await environmentById(ctx, args.environmentId)
    if (!environment || environment.approvedByUserId !== identity.subject || isRemoved(environment)) return true
    if (environment.automationAgentIds?.length) return false
    const now = Date.now()
    for (const status of ['pending', 'claimed'] as const) {
      const calls = await ctx.db.query('agentLocalToolCalls')
        .withIndex('by_environmentId_status_createdAt', q => q.eq('environmentId', args.environmentId).eq('status', status)).order('desc').take(20)
      if (calls.some(call => call.deadlineAt > now)) return false
    }
    return true
  },
})

/** The desktop app's page on this computer is open and will run what a browser sends to its threads. */
export const reportOpen = mutation({
  args: { workspaceId: v.string(), environmentId: v.string(), threadMarks: v.array(v.string()) },
  handler: async (ctx, args) => {
    const environment = await requireOwnComputer(ctx, args.workspaceId, args.environmentId)
    if (environment.kind !== 'local') throw new ConvexError('COMPUTER_NOT_FOUND')
    if (args.threadMarks.length > 10 || !args.threadMarks.every(mark => MARK.test(mark))) throw new ConvexError('INVALID_MARKS')
    await ctx.db.patch(environment._id, { remoteSeenAt: Date.now(), threadMarks: args.threadMarks })
    return null
  },
})

/** Overlay on this computer closed. */
export const reportClosed = mutation({
  args: { workspaceId: v.string(), environmentId: v.string() },
  handler: async (ctx, args) => {
    const environment = await requireOwnComputer(ctx, args.workspaceId, args.environmentId)
    await ctx.db.patch(environment._id, { remoteSeenAt: undefined })
    return null
  },
})

/**
 * Chrome says which local threads the Overlay app on its computer has, as hashes. The person's computer that reported
 * the same threads is the one Chrome is on.
 */
export const matchBrowser = mutation({
  args: { workspaceId: v.string(), environmentId: v.string(), threadMarks: v.array(v.string()) },
  handler: async (ctx, args) => {
    const browser = await requireOwnComputer(ctx, args.workspaceId, args.environmentId)
    if (browser.kind !== 'browser') throw new ConvexError('COMPUTER_NOT_FOUND')
    if (args.threadMarks.length > 1_000) throw new ConvexError('INVALID_MARKS')
    const marks = new Set(args.threadMarks)
    const rows = await ctx.db.query('agentEnvironments').withIndex('by_workspaceId', q => q.eq('workspaceId', args.workspaceId)).order('desc').take(200)
    const own = rows.filter(row => row.kind === 'local' && row.approvedByUserId === browser.approvedByUserId && !isRemoved(row))
    // With no threads there yet, it is the person's only computer that is open and has none either.
    const empty = marks.size === 0 ? own.filter(row => computerPageOpen(row, Date.now()) && row.threadMarks?.length === 0) : []
    const computer = own.find(row => row.threadMarks?.some(mark => marks.has(mark))) ?? (empty.length === 1 ? empty[0] : undefined)
    if (!computer) return false
    if (browser.computerEnvironmentId !== computer.environmentId) await ctx.db.patch(browser._id, { computerEnvironmentId: computer.environmentId })
    return true
  },
})
