import { v } from 'convex/values'
import { makeFunctionReference } from 'convex/server'
import type { Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import type { WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'
import { reduceThreadPullRequests } from '../../src/shared/agents/thread-pull-requests'
import { validateServerSecret } from './auth'

export const threadPullRequestValidator = v.object({
  owner: v.string(),
  repo: v.string(),
  number: v.number(),
  title: v.string(),
  url: v.string(),
  state: v.union(v.literal('draft'), v.literal('open'), v.literal('merged'), v.literal('closed')),
  observedAt: v.number(),
  updatedAt: v.optional(v.number()),
})

export async function projectAgentThreadPullRequests(
  ctx: Pick<MutationCtx, 'db' | 'scheduler'>,
  args: {
    conversationId: Id<'conversations'>
    workspaceId: string
    serverSecret?: string
  },
  previousParts: unknown,
  nextParts: unknown,
): Promise<void> {
  if (!validateServerSecret(args.serverSecret)) return
  const conversation = await ctx.db.get(args.conversationId)
  if (!conversation || conversation.deletedAt !== undefined
    || conversation.workspaceId !== args.workspaceId || !conversation.agentId) return

  const pullRequests = reduceThreadPullRequests(
    conversation.pullRequests as WorkspaceThreadPullRequest[] | undefined,
    previousParts,
    nextParts,
    Date.now(),
  )
  if (pullRequests === conversation.pullRequests) return
  await ctx.db.patch(conversation._id, { pullRequests })
  await scheduleThreadPullRequestRefresh(ctx, conversation._id, pullRequests)
}

/** Minutes until each GitHub re-check; the last delay repeats until the attempts run out (about two weeks). */
export const PULL_REQUEST_REFRESH_DELAYS_MINUTES = [1, 3, 10, 30, 60, 120, 240, 480, 720]

const refreshCheck = makeFunctionReference<'action', { conversationId: Id<'conversations'>; attempt: number }>(
  'agents/threadPullRequestRefresh:check',
)

/**
 * Starts the GitHub re-check chain (convex/agents/threadPullRequestRefresh.ts) from its first delay when a thread has
 * a PR that is open or a draft, so merges and closes made outside the thread still show up.
 */
export async function scheduleThreadPullRequestRefresh(
  ctx: Pick<MutationCtx, 'db' | 'scheduler'>,
  conversationId: Id<'conversations'>,
  pullRequests: readonly Pick<WorkspaceThreadPullRequest, 'state'>[] | undefined,
): Promise<void> {
  if (!pullRequests?.some(pr => pr.state === 'open' || pr.state === 'draft')) return
  const conversation = await ctx.db.get(conversationId)
  if (!conversation) return
  if (conversation.pullRequestRefreshJobId) {
    const job = await ctx.db.system.get(conversation.pullRequestRefreshJobId)
    if (job?.state.kind === 'pending') await ctx.scheduler.cancel(job._id)
  }
  const jobId = await ctx.scheduler.runAfter(PULL_REQUEST_REFRESH_DELAYS_MINUTES[0]! * 60_000, refreshCheck, {
    conversationId, attempt: 0,
  })
  await ctx.db.patch(conversationId, { pullRequestRefreshJobId: jobId })
}
