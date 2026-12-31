import { v } from 'convex/values'
import { query, type QueryCtx } from '../_generated/server'
import { requireServerSecret } from '../lib/auth'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { nativeDeploymentFeatureEnabled } from '../lib/nativeDeploymentPolicy'
import { workspaceBillingAccountFor } from './accounts'
import { effectivePaidPlanTier, tierHasWorkspaceScope, type WorkspacePlanTier } from '@/shared/billing/billing-pricing'

/** Thrown where something needs the Teams plan: invitations, the workspace scope, workspace channels and agents. */
export const TEAMS_PLAN_REQUIRED = 'TEAMS_PLAN_REQUIRED'

/**
 * Free, Personal or Teams for a workspace; `unlimited` where this deployment has no Overlay billing (self-hosted,
 * Enterprise). A canceled plan is Free. A plan that is past due keeps its tier: payment problems stop work through
 * execution access, not by hiding what the workspace has.
 */
export async function workspacePlanTierFor(ctx: Pick<QueryCtx, 'db'>, workspaceId: string): Promise<WorkspacePlanTier> {
  if (!(await nativeDeploymentFeatureEnabled(ctx, 'billing'))) return 'unlimited'
  const account = await workspaceBillingAccountFor(ctx, { workspaceId })
  if (!account || account.status !== 'active') return 'free'
  const plan = await ctx.db.query('billingAccountSubscriptions')
    .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', account.billingAccountId))
    .first()
  if (!plan || plan.planKind !== 'paid' || plan.status === 'canceled') return 'free'
  return effectivePaidPlanTier(plan.planTier, plan.planAmountCents)
}

/** Members and the workspace scope are Teams-only. */
export async function workspaceHasWorkspaceScope(ctx: Pick<QueryCtx, 'db'>, workspaceId: string): Promise<boolean> {
  return tierHasWorkspaceScope(await workspacePlanTierFor(ctx, workspaceId))
}

export async function requireTeamsPlan(ctx: Pick<QueryCtx, 'db'>, workspaceId: string): Promise<void> {
  if (!(await workspaceHasWorkspaceScope(ctx, workspaceId))) throw new Error(TEAMS_PLAN_REQUIRED)
}

/**
 * Whether this person may connect the workspace's own AI and apps: on Teams, or while they are still setting up the
 * workspace they created, which asks for its plan last. Only connections use this; invitations, channels, agents and
 * moves always need Teams. What was connected stays if they choose a smaller plan, as when a Teams plan ends.
 */
export async function mayConnectForWorkspace(ctx: Pick<QueryCtx, 'db'>, args: { workspaceId: string; userId: string }): Promise<boolean> {
  if (await workspaceHasWorkspaceScope(ctx, args.workspaceId)) return true
  const principal = await ctx.db.query('workspacePrincipals')
    .withIndex('by_workspaceId_userId', (q) => q.eq('workspaceId', args.workspaceId).eq('userId', args.userId)).unique()
  if (!principal || principal.archivedAt) return false
  const membership = await ctx.db.query('workspaceMemberships')
    .withIndex('by_workspaceId_principalId', (q) => q.eq('workspaceId', args.workspaceId).eq('principalId', principal.principalId)).unique()
  return membership?.status === 'active' && membership.role === 'owner' && membership.setupPending === true
}

/** The workspace's plan tier, live, for any active member. Null without access. */
export const forWorkspace = query({
  args: { workspaceId: v.string() },
  returns: v.union(v.literal('free'), v.literal('personal'), v.literal('teams'), v.literal('unlimited'), v.null()),
  handler: async (ctx, { workspaceId }) => {
    try {
      await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    return await workspacePlanTierFor(ctx, workspaceId)
  },
})

const tierValidator = v.union(v.literal('free'), v.literal('personal'), v.literal('teams'), v.literal('unlimited'))

/** The same tier for Overlay's server, which has already checked the caller is a member (an app connected over MCP). */
export const forWorkspaceByServer = query({
  args: { serverSecret: v.string(), workspaceId: v.string() },
  returns: tierValidator,
  handler: async (ctx, { serverSecret, workspaceId }) => {
    requireServerSecret(serverSecret)
    return await workspacePlanTierFor(ctx, workspaceId)
  },
})
