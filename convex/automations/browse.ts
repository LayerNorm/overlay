import { v } from 'convex/values'
import { query, type QueryCtx } from '../_generated/server'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { getReadableRow } from '../lib/resourceScope'
import { listWorkspaceAutomations, withNextRun } from './automations'
import { currentEnvironment, isRemoved } from '../lib/connectedComputers'
import { isWaitingForOwner } from '../lib/automationThreadRuns'

const RUN_HISTORY_LIMIT = 50

/** The signed-in member with `automations.use` and the Automations deployment feature, the checks the routes make. */
async function automationViewerOrNull(ctx: QueryCtx, workspaceId: string) {
  try {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    await requireNativeCapability(ctx, viewer.userId, 'automations.use')
    return viewer
  } catch {
    return null
  }
}

/**
 * Automations the member can see in a view, newest first and live: definition, schedule, enabled state and next run.
 * Agent-owned ones are left out unless asked for (they live under their agent). Null without access.
 */
export const list = query({
  args: {
    workspaceId: v.string(),
    view: v.optional(v.union(v.literal('personal'), v.literal('workspace'), v.literal('archived'))),
    includeAgentBound: v.optional(v.boolean()),
  },
  handler: async (ctx, { workspaceId, view, includeAgentBound }) => {
    const viewer = await automationViewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    return (await listWorkspaceAutomations(ctx, { userId: viewer.userId, workspaceId, view }))
      .filter(row => !row.deletedAt && (includeAgentBound || !row.agentId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 100)
  },
})

/** One automation, live; null when it is deleted or the member cannot read it. */
export const get = query({
  args: { workspaceId: v.string(), automationId: v.id('automations') },
  handler: async (ctx, { workspaceId, automationId }) => {
    const viewer = await automationViewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    const row = await getReadableRow(ctx, { row: await ctx.db.get(automationId), userId: viewer.userId, workspaceId })
    if (!row || row.deletedAt) return null
    // A thread deleted from its agent's list leaves the automation without one. The page then opens the automation
    // with no thread, instead of a thread nobody can read; the next run or message starts a fresh one.
    if (row.localEnvironmentId) {
      const computer = await currentEnvironment(ctx, row.localEnvironmentId)
      return { ...withNextRun(row), conversationId: undefined,
        computer: computer && !isRemoved(computer) ? { environmentId: computer.environmentId, name: computer.name } : null }
    }
    const thread = row.conversationId ? await ctx.db.get(row.conversationId) : null
    return thread && !thread.deletedAt ? row : { ...row, conversationId: undefined }
  },
})

/**
 * An automation's runs, newest first, live through admission, execution, retries and the terminal state. Only its
 * owner sees them, as on the server route.
 */
export const runs = query({
  args: { workspaceId: v.string(), automationId: v.id('automations') },
  handler: async (ctx, { workspaceId, automationId }) => {
    const viewer = await automationViewerOrNull(ctx, workspaceId)
    if (!viewer) return []
    const automation = await ctx.db.get(automationId)
    if (!automation || automation.userId !== viewer.userId || automation.deletedAt || automation.workspaceId !== workspaceId) return []
    const runs = await ctx.db.query('automationRuns')
      .withIndex('by_automationId_createdAt', q => q.eq('automationId', automationId))
      .order('desc')
      .take(RUN_HISTORY_LIMIT)
    return await Promise.all(runs.map(async run => (
      await isWaitingForOwner(ctx, run) ? { ...run, waitingForOwner: true } : run
    )))
  },
})

/** Personal Gmail rules never expose provider identifiers or email content to the sidebar. */
export const eventRules = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, { workspaceId }) => {
    const viewer = await automationViewerOrNull(ctx, workspaceId)
    if (!viewer) return []
    const workspace = await ctx.db.query('workspaces').withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId)).unique()
    if (workspace?.kind !== 'personal' || workspace.personalOwnerUserId !== viewer.userId) return []
    const rules = await ctx.db.query('automationEventRules').withIndex('by_agent',
      q => q.eq('ownerId', viewer.userId).eq('workspaceId', workspaceId)).take(100)
    return Promise.all(rules.map(async rule => {
      const recent = await ctx.db.query('automationEventDeliveries').withIndex('by_rule',
        q => q.eq('ruleId', rule._id)).order('desc').take(5)
      return {
        _id: 'event:' + rule._id, agentId: rule.agentId, conversationId: rule.conversationId,
        name: rule.name || 'Gmail reply drafts', email: rule.email, instructions: rule.instructions,
        state: rule.state, enabled: rule.state === 'active', scope: 'personal' as const,
        createdAt: rule._creationTime, updatedAt: rule.updatedAt ?? rule.enabledAt,
        recent: recent.map(d => ({ id: d._id, at: d._creationTime, state: d.state })),
      }
    }))
  },
})
