import { ConvexError, v } from 'convex/values'
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { currentEnvironment, isRemoved } from '../lib/connectedComputers'
import { DEFAULT_SCHEDULE } from '../../src/shared/automations/schedule'
import { computeNextRunAt, getAutomationRunPolicyViolation, hasQueuedOrRunningRun } from './automations'
import { enqueueTerminalWebhook } from './terminalWebhook'

/**
 * Automations that run on their owner's computer (internal/develop/private-threads.md, "Automations on a computer").
 * Overlay there asks what is due, takes each run once, runs it in a thread on that computer with the person's own AI,
 * and says how it ended. What the run said stays on the computer.
 */

/** A run asked for while the computer was away is still wanted for a day. */
const QUEUED_FOR_MS = 24 * 60 * 60_000
/** The computer's clock may be a little ahead of ours. */
const CLOCK_SKEW_MS = 5_000
const MAX_ERROR_CHARACTERS = 2_000

async function requireRunner(ctx: QueryCtx, workspaceId: string) {
  const viewer = await requireNativeWorkspace(ctx, workspaceId)
  await requireNativeCapability(ctx, viewer.userId, 'automations.use')
  return viewer
}

/** Whether this computer is the automation's, still connected by its owner and on. */
async function runsOn(ctx: QueryCtx, automation: Doc<'automations'>, environmentId: string): Promise<boolean> {
  const environment = automation.localEnvironmentId ? await currentEnvironment(ctx, automation.localEnvironmentId) : null
  return environment?.environmentId === environmentId && !isRemoved(environment) && environment.pausedAt === undefined
    && environment.workspaceId === automation.workspaceId && environment.approvedByUserId === automation.userId
}

/** For Overlay on a computer: its automations, when each runs next, and the runs waiting for it or open on it. */
export const waiting = query({
  args: { workspaceId: v.string(), environmentId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireRunner(ctx, args.workspaceId)
    const rows = (await ctx.db.query('automations')
      .withIndex('by_workspaceId_userId', q => q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId)).collect())
      .filter(row => row.localEnvironmentId && !row.deletedAt && row.archivedAt === undefined)
    const found = await Promise.all(rows.map(async row => {
      if (!await runsOn(ctx, row, args.environmentId)) return null
      const open: Doc<'automationRuns'>[] = []
      for (const status of ['queued', 'running', 'cancel_requested'] as const) {
        open.push(...await ctx.db.query('automationRuns')
          .withIndex('by_automationId_status', q => q.eq('automationId', row._id).eq('status', status)).order('desc').take(10))
      }
      return {
        id: row._id, name: row.name || row.title || 'Automation',
        instructions: (row.instructions || row.instructionsMarkdown || '').trim(),
        agentId: row.agentId ?? null, modelId: row.modelId ?? null,
        nextRunAt: row.enabled === false ? null : row.localNextRunAt ?? null,
        runs: open.filter(run => run.localEnvironmentId).map(run => ({
          id: run._id, status: run.status as 'queued' | 'running' | 'cancel_requested', createdAt: run.createdAt, startedAt: run.startedAt ?? null,
        })),
      }
    }))
    return found.filter(row => row !== null)
  },
})

/**
 * Takes the automation's scheduled run that is due, or a run that waits for it. Null when there is nothing to run any
 * more, so two windows never run it twice. However many runs the computer slept through, it does one.
 */
export const claim = mutation({
  args: { workspaceId: v.string(), environmentId: v.string(), automationId: v.id('automations'), runId: v.optional(v.id('automationRuns')) },
  returns: v.union(v.id('automationRuns'), v.null()),
  handler: async (ctx, args) => {
    const viewer = await requireRunner(ctx, args.workspaceId)
    const automation = await ctx.db.get(args.automationId)
    if (!automation || automation.userId !== viewer.userId || automation.workspaceId !== args.workspaceId || automation.deletedAt
      || automation.archivedAt !== undefined || !await runsOn(ctx, automation, args.environmentId)) return null
    const now = Date.now()
    const started = { status: 'running' as const, localEnvironmentId: args.environmentId, startedAt: now, updatedAt: now }
    if (args.runId) {
      const run = await ctx.db.get(args.runId)
      if (!run || run.automationId !== automation._id || run.status !== 'queued' || !run.localEnvironmentId) return null
      if (run.createdAt < now - QUEUED_FOR_MS) {
        await ctx.db.patch(run._id, { status: 'failed', completedAt: now, updatedAt: now, error: 'Your computer wasn’t available for a day, so this run didn’t start.' })
        return null
      }
      await ctx.db.patch(run._id, started)
      return run._id
    }
    const scheduledFor = automation.localNextRunAt
    if (automation.enabled === false || scheduledFor === undefined || scheduledFor > now + CLOCK_SKEW_MS) return null
    const violation = await getAutomationRunPolicyViolation(ctx, automation)
    if (violation) {
      await ctx.db.patch(automation._id, { enabled: false, localNextRunAt: undefined, lastError: violation, updatedAt: now })
      return null
    }
    const busy = (automation.concurrencyPolicy ?? 'skip') === 'skip' && await hasQueuedOrRunningRun(ctx, automation._id, now)
    await ctx.db.patch(automation._id, {
      localNextRunAt: computeNextRunAt(automation.schedule ?? DEFAULT_SCHEDULE, Math.max(now, scheduledFor), automation.timezone),
    })
    const run = { automationId: automation._id, userId: automation.userId, scheduledFor, createdAt: now }
    if (busy) {
      await ctx.db.insert('automationRuns', { ...run, status: 'skipped', localEnvironmentId: args.environmentId, completedAt: now, updatedAt: now,
        error: 'Skipped because a previous run is still queued or running.' })
      return null
    }
    return await ctx.db.insert('automationRuns', { ...run, ...started })
  },
})

async function requireOpenRun(ctx: MutationCtx, workspaceId: string, runId: Doc<'automationRuns'>['_id']) {
  const viewer = await requireRunner(ctx, workspaceId)
  const run = await ctx.db.get(runId)
  const automation = run ? await ctx.db.get(run.automationId) : null
  if (!run || !automation || run.userId !== viewer.userId || automation.workspaceId !== workspaceId || !run.localEnvironmentId) {
    throw new ConvexError('RUN_NOT_FOUND')
  }
  return run.status === 'running' || run.status === 'cancel_requested' ? { run, automation } : null
}

/** How a run ended, once. `waiting` when it stopped to ask its owner something. */
export const finish = mutation({
  args: { workspaceId: v.string(), runId: v.id('automationRuns'), error: v.optional(v.string()), waiting: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const open = await requireOpenRun(ctx, args.workspaceId, args.runId)
    if (!open) return null
    const { run, automation } = open
    const now = Date.now()
    const error = args.error?.slice(0, MAX_ERROR_CHARACTERS)
    const status = run.status === 'cancel_requested' ? 'cancelled' : error ? 'failed' : 'completed'
    await ctx.db.patch(run._id, { status, completedAt: now, updatedAt: now, ...(status === 'failed' ? { error } : {}),
      ...(args.waiting ? { stage: 'asked_owner' } : {}) })
    await ctx.db.patch(automation._id, { lastRunAt: now, lastRunStatus: status, lastError: status === 'failed' ? error : undefined })
    if (status === 'completed') await enqueueTerminalWebhook(ctx, run, { type: 'automation.finished' }, now)
    if (status === 'failed') await enqueueTerminalWebhook(ctx, run, { type: 'automation.failed', error: error! }, now)
    return null
  },
})
