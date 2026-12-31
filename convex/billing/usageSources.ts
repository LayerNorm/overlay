import { v } from 'convex/values'
import { canManageWorkspace } from '@overlay/workspace-contracts'
import type { Doc } from '../_generated/dataModel'
import { query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { AUTOMATION_RUN_TURN_PREFIX } from '../../src/shared/automations/run-identity'
import { workspaceBillingAccountFor } from './accounts'
import { currentBillingPeriod } from './billingPeriod'

const DAY_MS = 24 * 60 * 60 * 1000
/** Day rows in a period: days × people × agents and automations. */
const MAX_ROWS = 8_000

/** What ran a harness turn, as `agent:<id>` or `automation:<id>`. A sub-agent's work counts for whatever started it. */
export async function harnessRunSource(ctx: Pick<QueryCtx, 'db'>, runId: string): Promise<string | undefined> {
  const byRunId = (id: string) => ctx.db.query('harnessRuns').withIndex('by_runId', (q) => q.eq('runId', id)).first()
  const run = await byRunId(runId)
  const deliveryId = run?.deliveryAgentRunId ?? (run && run.rootRunId !== runId ? (await byRunId(run.rootRunId))?.deliveryAgentRunId : undefined)
  const id = deliveryId ? ctx.db.normalizeId('conversationAgentRuns', deliveryId) : null
  const delivery = id ? await ctx.db.get(id) : null
  if (!delivery) return undefined
  if (delivery.turnId.startsWith(AUTOMATION_RUN_TURN_PREFIX)) {
    const automationRunId = ctx.db.normalizeId('automationRuns', delivery.turnId.slice(AUTOMATION_RUN_TURN_PREFIX.length))
    const automationRun = automationRunId ? await ctx.db.get(automationRunId) : null
    if (automationRun) return `automation:${automationRun.automationId}`
  }
  return delivery.agentId ? `agent:${delivery.agentId}` : undefined
}

/** Adds a charge to the day total of the agent or automation that made it. */
export async function addToSourceDay(ctx: Pick<MutationCtx, 'db'>, row: { billingAccountId?: string; userId: string; cents?: number; createdAt: number }, source: string | undefined) {
  if (!source || !/^(agent|automation):./.test(source) || !row.billingAccountId || !row.cents || row.cents <= 0) return
  const { billingAccountId, userId, cents } = row
  const day = Math.floor(row.createdAt / DAY_MS) * DAY_MS
  const existing = await ctx.db.query('usageSourceDays')
    .withIndex('by_account_day_user_source', (q) => q.eq('billingAccountId', billingAccountId).eq('day', day).eq('userId', userId).eq('source', source))
    .unique()
  if (existing) await ctx.db.patch(existing._id, { cents: existing.cents + cents })
  else await ctx.db.insert('usageSourceDays', { billingAccountId, day, userId, source, cents })
}

type SourceSpend =
  | { kind: 'agent'; id: string; name: string; cents: number; agent?: Pick<Doc<'workspaceAgentDefinitions'>, 'isDefault' | 'agentRole' | 'avatarShape' | 'avatarColor'> }
  | { kind: 'automation'; id: string; name: string; cents: number }

/**
 * Workspace → Usage, live, for owners and admins: what each agent and automation spent since the first whole day of
 * this billing period. Someone's personal agent or automation is counted but not named. Null for anyone else.
 */
export const list = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, { workspaceId }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId).catch(() => null)
    if (!viewer || !canManageWorkspace(viewer.membership.role)) return null
    const account = await workspaceBillingAccountFor(ctx, { workspaceId })
    if (!account) return { sources: [], truncated: false }
    const { periodStart } = await currentBillingPeriod(ctx, account.billingAccountId, Date.now())
    const rows = await ctx.db.query('usageSourceDays')
      .withIndex('by_account_day_user_source', (q) => q.eq('billingAccountId', account.billingAccountId).gte('day', Math.floor(periodStart / DAY_MS) * DAY_MS))
      .take(MAX_ROWS + 1)
    const spent = new Map<string, number>()
    for (const row of rows.slice(0, MAX_ROWS)) spent.set(row.source, (spent.get(row.source) ?? 0) + row.cents)
    const sources = await Promise.all([...spent].map(([source, cents]) => describe(ctx, viewer.userId, source, Math.round(cents * 100) / 100)))
    return { sources: sources.sort((a, b) => b.cents - a.cents), truncated: rows.length > MAX_ROWS }
  },
})

async function describe(ctx: Pick<QueryCtx, 'db'>, viewerUserId: string, source: string, cents: number): Promise<SourceSpend> {
  const split = source.indexOf(':')
  const id = source.slice(split + 1)
  if (source.startsWith('automation:')) {
    const rowId = ctx.db.normalizeId('automations', id)
    const automation = rowId ? await ctx.db.get(rowId) : null
    const mayName = automation && (automation.scope === 'workspace' || automation.userId === viewerUserId)
    return { kind: 'automation', id, cents, name: !automation ? 'Deleted automation' : mayName ? automation.name || 'Automation' : 'Someone’s personal automation' }
  }
  const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', (q) => q.eq('agentId', id)).first()
  if (!agent || agent.deletedAt) return { kind: 'agent', id, cents, name: 'Deleted agent' }
  const own = agent.chiefOwnerUserId === viewerUserId
  if ((agent.visibility === 'creator' || agent.agentRole === 'personal_chief') && !own) {
    const creator = await ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', agent.createdByPrincipalId)).unique()
    if (creator?.userId !== viewerUserId) return { kind: 'agent', id, cents, name: 'Someone’s personal agent' }
  }
  return { kind: 'agent', id, cents, name: agent.name, agent: { isDefault: agent.isDefault, agentRole: agent.agentRole, avatarShape: agent.avatarShape, avatarColor: agent.avatarColor } }
}
