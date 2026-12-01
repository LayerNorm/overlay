import { canManageWorkspace } from '@overlay/workspace-contracts'
import type { Doc } from '../../_generated/dataModel'
import type { QueryCtx } from '../../_generated/server'
import { isWorkspaceTrial } from '../../../src/shared/billing/execution-access'

type Ctx = Pick<QueryCtx, 'db'>
export type ClosingTarget = { userId?: string; workspaceId?: string }
/** `unpaidTrialOnly`: others can manage the plan, so it ends only while it's an unpaid trial on this person's card. */
export type ClosingPlan = { plan: Doc<'billingAccountSubscriptions'>; unpaidTrialOnly: boolean }

/** A plan Stripe could still charge for: a trial, a paid plan, or one whose last payment failed. */
export function isLivePlan(plan: Doc<'billingAccountSubscriptions'> | null): boolean {
  return Boolean(plan?.providerSubscriptionId) && plan!.planKind === 'paid' && plan!.status !== 'canceled'
}

/** A trial whose first payment isn't confirmed, including after that payment failed (Stripe keeps retrying). */
function isUnpaidTrial(plan: Doc<'billingAccountSubscriptions'> | null): boolean {
  return isLivePlan(plan) && plan!.paidPeriodStart === undefined
    && (isWorkspaceTrial(plan) || plan!.trialSubscriptionId === plan!.providerSubscriptionId)
}

const planOf = (ctx: Ctx, billingAccountId: string) => ctx.db.query('billingAccountSubscriptions')
  .withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', billingAccountId)).unique()

const workspacePlan = async (ctx: Ctx, workspaceId: string) => {
  const account = await ctx.db.query('billingAccounts').withIndex('by_workspaceId', (q) => q.eq('workspaceId', workspaceId)).unique()
  return account ? await planOf(ctx, account.billingAccountId) : null
}

const workspaceOf = (ctx: Ctx, workspaceId: string) =>
  ctx.db.query('workspaces').withIndex('by_workspaceId', (q) => q.eq('workspaceId', workspaceId)).unique()

/** The people who can manage the workspace and its billing. Deleting an account takes it out of every workspace. */
export async function managers(ctx: Ctx, workspaceId: string): Promise<Doc<'workspacePrincipals'>[]> {
  const memberships = await ctx.db.query('workspaceMemberships').withIndex('by_workspaceId', (q) => q.eq('workspaceId', workspaceId)).collect()
  const principals = await Promise.all(memberships.filter((row) => row.status === 'active' && canManageWorkspace(row.role)).map((row) =>
    ctx.db.query('workspacePrincipals').withIndex('by_principalId', (q) => q.eq('principalId', row.principalId)).unique()))
  return principals.filter((row) => row !== null && row.type === 'human' && Boolean(row.userId) && row.archivedAt === undefined) as Doc<'workspacePrincipals'>[]
}

/** Accounts deleted before that still look like members, and only have this row missing. */
const hasAccount = async (ctx: Ctx, principal: Doc<'workspacePrincipals'>) =>
  await ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', principal.userId!)).first() !== null

/** Once this person is gone, nobody can open the workspace's billing: they manage it and no other account does. */
async function isLastManager(ctx: Ctx, principal: Doc<'workspacePrincipals'>): Promise<boolean> {
  const [workspace, people] = await Promise.all([workspaceOf(ctx, principal.workspaceId), managers(ctx, principal.workspaceId)])
  if (!people.some((row) => row._id === principal._id)) return false
  // Billing can't be opened in an archived workspace, whoever is left.
  if (workspace?.status !== 'active') return true
  const others = await Promise.all(people.filter((row) => row._id !== principal._id).map((row) => hasAccount(ctx, row)))
  return !others.includes(true)
}

/**
 * Nobody can open this billing account's billing now. Plans are ended automatically on this answer, so a missing
 * account row alone never counts; `includeMissingAccounts` adds those for a person to review.
 */
export async function isAbandoned(ctx: Ctx, billingAccountId: string, includeMissingAccounts = false): Promise<boolean> {
  const account = await ctx.db.query('billingAccounts').withIndex('by_billingAccountId', (q) => q.eq('billingAccountId', billingAccountId)).unique()
  const workspace = account?.workspaceId ? await workspaceOf(ctx, account.workspaceId) : null
  if (!workspace) return false
  if (workspace.status !== 'active') return true
  const people = await managers(ctx, workspace.workspaceId)
  if (people.length === 0) return true
  return includeMissingAccounts && !(await Promise.all(people.map((row) => hasAccount(ctx, row)))).includes(true)
}

/**
 * The plans that must end with a workspace being archived or a person being deleted, live or not. For a person, that's
 * the unpaid trial they started, and the plan of every workspace nobody else can manage.
 */
export async function closingPlans(ctx: Ctx, target: ClosingTarget): Promise<ClosingPlan[]> {
  const { userId, workspaceId } = target
  if (Boolean(userId) === Boolean(workspaceId)) throw new Error('closing_target_required')
  if (workspaceId) {
    const plan = await workspacePlan(ctx, workspaceId)
    return plan ? [{ plan, unpaidTrialOnly: false }] : []
  }
  const [person, principals] = await Promise.all([
    ctx.db.query('subscriptions').withIndex('by_userId', (q) => q.eq('userId', userId!)).first(),
    ctx.db.query('workspacePrincipals').withIndex('by_userId', (q) => q.eq('userId', userId)).collect(),
  ])
  const trialAccount = person?.workspaceTrialBillingAccountId
  const trial = trialAccount ? await planOf(ctx, trialAccount) : null
  const managed = await Promise.all(principals.filter((row) => row.type === 'human').map(async (principal) =>
    await isLastManager(ctx, principal) ? await workspacePlan(ctx, principal.workspaceId) : null))
  const closing = managed.filter((plan) => plan !== null).map((plan) => ({ plan, unpaidTrialOnly: false }))
  if (trial && isUnpaidTrial(trial) && !closing.some(({ plan }) => plan._id === trial._id)) closing.push({ plan: trial, unpaidTrialOnly: true })
  return closing
}

/** Checked in the transaction that deletes or archives, for a plan that started after Stripe was asked. */
export async function hasLiveClosingPlan(ctx: Ctx, target: ClosingTarget): Promise<boolean> {
  return (await closingPlans(ctx, target)).some(({ plan }) => isLivePlan(plan))
}
