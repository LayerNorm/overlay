import { v } from 'convex/values'
import type { Doc } from '../_generated/dataModel'
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { bindAutomationThread, computeNextRunAt, workspaceIsPaid } from '../automations/automations'
import { canEdit, visibleRow } from './directory'
import { withUtcFields } from '@/shared/automations/schedule'
import { AGENT_CHECK_IN_INSTRUCTIONS, AGENT_CHECK_IN_NAME, DEFAULT_CHECK_IN_HOUR } from '@/shared/agents/check-in'

/**
 * Each agent's built-in Daily check-in: an ordinary daily automation that runs the agent in one thread of its own, owned
 * by the person who can edit the agent and first turned it on (or opened the agent while it was unset). On by default.
 */

type Viewer = Awaited<ReturnType<typeof requireNativeWorkspace>>

async function agentFor(ctx: QueryCtx, viewer: Viewer, agentId: string) {
  const row = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', agentId)).unique()
  const visible = await visibleRow(ctx, row, viewer)
  return visible && !visible.archivedAt ? visible : null
}

async function checkInFor(ctx: QueryCtx, agentId: string): Promise<Doc<'automations'> | null> {
  const rows = await ctx.db.query('automations').withIndex('by_checkInAgentId', q => q.eq('checkInAgentId', agentId)).take(10)
  return rows.find(row => !row.deletedAt) ?? null
}

function validTimeZone(timeZone: string | undefined): string {
  const zone = timeZone?.trim()
  if (!zone) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return 'UTC'
  }
}

function assertTime(hour: number, minute: number) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error('CHECK_IN_INVALID_TIME')
  }
}

async function insertCheckIn(ctx: MutationCtx, args: {
  viewer: Viewer
  agent: Doc<'workspaceAgentDefinitions'>
  enabled: boolean
  hour: number
  minute: number
  timeZone: string
}) {
  const now = Date.now()
  const schedule = withUtcFields({ kind: 'daily', hour: args.hour, minute: args.minute }, args.timeZone, now)
  const id = await ctx.db.insert('automations', {
    userId: args.viewer.userId,
    workspaceId: args.viewer.workspaceId,
    scope: 'personal',
    name: AGENT_CHECK_IN_NAME,
    description: `${args.agent.name} reviews its work every day.`,
    instructions: AGENT_CHECK_IN_INSTRUCTIONS,
    enabled: args.enabled,
    schedule,
    timezone: args.timeZone,
    nextRunAt: args.enabled ? computeNextRunAt(schedule, now, args.timeZone) : undefined,
    agentId: args.agent.agentId,
    checkInAgentId: args.agent.agentId,
    concurrencyPolicy: 'skip',
    createdByAgent: true,
    createdAt: now,
    updatedAt: now,
  })
  const created = await ctx.db.get(id)
  if (created) await bindAutomationThread(ctx, created)
  return id
}

/** The agent's check-in as the viewer may see it, or null without access. `exists: false` means never set up. */
export const get = query({
  args: { workspaceId: v.string(), agentId: v.string() },
  handler: async (ctx, args) => {
    let viewer: Viewer
    try {
      viewer = await requireNativeWorkspace(ctx, args.workspaceId)
      await requireNativeCapability(ctx, viewer.userId, 'automations.use')
    } catch {
      return null
    }
    const agent = await agentFor(ctx, viewer, args.agentId)
    if (!agent) return null
    const row = await checkInFor(ctx, args.agentId)
    const editable = canEdit(agent, viewer)
    if (!row) return { exists: false as const, canEdit: editable, enabled: false, hour: DEFAULT_CHECK_IN_HOUR, minute: 0, timeZone: null }
    const mine = row.userId === viewer.userId
    return {
      exists: true as const,
      canEdit: editable,
      enabled: row.enabled === true,
      hour: row.schedule?.hour ?? DEFAULT_CHECK_IN_HOUR,
      minute: row.schedule?.minute ?? 0,
      timeZone: row.timezone ?? 'UTC',
      ownedByViewer: mine,
      // Only its owner can open the check-in thread, like any automation's thread.
      ...(mine ? { automationId: row._id, conversationId: row.conversationId, lastRunAt: row.lastRunAt, nextRunAt: row.nextRunAt, lastError: row.lastError } : {}),
    }
  },
})

/**
 * Turns on an agent's check-in at 9:00 AM in the viewer's time zone the first time someone who can edit the agent opens
 * it, so check-ins are on by default. Does nothing once a check-in exists (on or off), when the viewer cannot edit the
 * agent, or when the workspace has no paid plan yet.
 */
export const ensureDefault = mutation({
  args: { workspaceId: v.string(), agentId: v.string(), timeZone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    await requireNativeCapability(ctx, viewer.userId, 'automations.use')
    const agent = await agentFor(ctx, viewer, args.agentId)
    if (!agent || !canEdit(agent, viewer)) return null
    if (await checkInFor(ctx, args.agentId)) return null
    if (!await workspaceIsPaid(ctx, viewer.userId, viewer.workspaceId)) return null
    await insertCheckIn(ctx, { viewer, agent, enabled: true, hour: DEFAULT_CHECK_IN_HOUR, minute: 0, timeZone: validTimeZone(args.timeZone) })
    return null
  },
})

/** Turns an agent's check-in on or off, or moves its time. Anyone who can edit the agent may. */
export const set = mutation({
  args: {
    workspaceId: v.string(),
    agentId: v.string(),
    enabled: v.boolean(),
    hour: v.number(),
    minute: v.number(),
    timeZone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    await requireNativeCapability(ctx, viewer.userId, 'automations.use')
    const agent = await agentFor(ctx, viewer, args.agentId)
    if (!agent) throw new Error('AGENT_NOT_FOUND')
    if (!canEdit(agent, viewer)) throw new Error('Unauthorized')
    assertTime(args.hour, args.minute)
    const row = await checkInFor(ctx, args.agentId)
    if (args.enabled && !await workspaceIsPaid(ctx, row?.userId ?? viewer.userId, viewer.workspaceId)) {
      throw new Error('automation_paid_plan_required')
    }
    const timeZone = validTimeZone(args.timeZone ?? row?.timezone)
    if (!row) {
      await insertCheckIn(ctx, { viewer, agent, enabled: args.enabled, hour: args.hour, minute: args.minute, timeZone })
      return null
    }
    const now = Date.now()
    const schedule = withUtcFields({ kind: 'daily', hour: args.hour, minute: args.minute }, timeZone, now)
    await ctx.db.patch(row._id, {
      enabled: args.enabled,
      schedule,
      timezone: timeZone,
      nextRunAt: args.enabled ? computeNextRunAt(schedule, now, timeZone) : undefined,
      updatedAt: now,
    })
    return null
  },
})
