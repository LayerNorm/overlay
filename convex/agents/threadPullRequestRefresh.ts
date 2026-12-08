import { v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalAction, internalMutation, internalQuery } from '../_generated/server'
import { fetchAppCallback } from '../lib/appCallback'
import type { WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'
import { PULL_REQUEST_REFRESH_DELAYS_MINUTES as DELAYS_MINUTES, scheduleThreadPullRequestRefresh } from '../lib/threadPullRequests'

/**
 * A thread's pull requests are first recorded from the agent's own GitHub tool calls, so a PR merged by a merge
 * queue, a person on GitHub or a shell command would stay "Open" forever. While any of a thread's PRs is open or a
 * draft, this asks the app server for their GitHub state on a backing-off schedule and records merges and closes.
 * The app server reads them with the Overlay GitHub App where it is installed, and anonymously otherwise, so a private
 * repository without the app keeps the state the agent last saw. (Convex's shared addresses quickly exhaust GitHub's
 * anonymous limit, so Convex never asks GitHub itself.)
 */

const MAX_ATTEMPTS = 40

type PullKey = Pick<WorkspaceThreadPullRequest, 'owner' | 'repo' | 'number'>
const pending = (pr: Pick<WorkspaceThreadPullRequest, 'state'>) => pr.state === 'open' || pr.state === 'draft'
const keyOf = (pr: PullKey) => `${pr.owner.toLowerCase()}/${pr.repo.toLowerCase()}#${pr.number}`

export const pendingPullRequests = internalQuery({
  args: { conversationId: v.id('conversations') },
  handler: async (ctx, { conversationId }) => {
    const conversation = await ctx.db.get(conversationId)
    if (!conversation || conversation.deletedAt !== undefined) return []
    return (conversation.pullRequests ?? []).filter(pending)
      .map(pr => ({ owner: pr.owner, repo: pr.repo, number: pr.number }))
  },
})

export type GitHubPull = {
  state?: string
  merged?: boolean
  merged_at?: string | null
  draft?: boolean
  title?: string
  updated_at?: string
}

export function githubPullState(pull: GitHubPull): WorkspaceThreadPullRequest['state'] | null {
  if (pull.merged === true || (pull.merged_at ?? null) !== null) return 'merged'
  if (pull.state === 'closed') return 'closed'
  if (pull.state === 'open') return pull.draft === true ? 'draft' : 'open'
  return null
}

const observationValidator = v.object({
  key: v.string(),
  state: v.union(v.literal('draft'), v.literal('open'), v.literal('merged'), v.literal('closed')),
  title: v.optional(v.string()),
  updatedAt: v.optional(v.number()),
})
type Observation = typeof observationValidator.type

export function observationFromGitHub(pr: PullKey, pull: GitHubPull): Observation | null {
  const state = githubPullState(pull)
  if (!state) return null
  const updatedAt = pull.updated_at ? Date.parse(pull.updated_at) : Number.NaN
  const title = typeof pull.title === 'string' ? pull.title.trim() : ''
  return {
    key: keyOf(pr),
    state,
    ...(title && title.length <= 512 ? { title } : {}),
    ...(Number.isFinite(updatedAt) && updatedAt > 0 ? { updatedAt } : {}),
  }
}

/** Asks the app server, which holds the GitHub App key, for the pulls' current state. */
async function readFromApp(pulls: PullKey[]): Promise<Array<PullKey & { pull: GitHubPull | null }> | null> {
  const baseUrl = process.env.OVERLAY_BFF_URL?.replace(/\/$/, '')
  const secret = process.env.INTERNAL_API_SECRET
  if (!baseUrl || !secret) {
    console.warn('[threadPullRequestRefresh] OVERLAY_BFF_URL or INTERNAL_API_SECRET is not configured')
    return null
  }
  try {
    const response = await fetchAppCallback(`${baseUrl}/api/v1/github/pull-requests`, {
      method: 'POST',
      headers: { 'x-internal-api-secret': secret, 'content-type': 'application/json' },
      body: JSON.stringify({ pulls }),
    })
    if (!response.ok) {
      console.warn('[threadPullRequestRefresh] the app answered', response.status)
      return null
    }
    const body = await response.json() as { pulls?: Array<PullKey & { pull: GitHubPull | null }> }
    return Array.isArray(body.pulls) ? body.pulls : null
  } catch (error) {
    // Network trouble: the next check tries again.
    console.warn('[threadPullRequestRefresh] asking the app failed', error instanceof Error ? error.message : String(error))
    return null
  }
}

export const check = internalAction({
  args: { conversationId: v.id('conversations'), attempt: v.number() },
  handler: async (ctx, { conversationId, attempt }) => {
    const pulls = await ctx.runQuery(internal.agents.threadPullRequestRefresh.pendingPullRequests, { conversationId })
    if (pulls.length === 0) return
    const answers = await readFromApp(pulls.slice(0, 20)) ?? []
    const observations: Observation[] = []
    for (const answer of answers) {
      if (!answer?.pull || typeof answer.owner !== 'string' || typeof answer.repo !== 'string') continue
      const observation = observationFromGitHub(answer, answer.pull)
      if (observation) observations.push(observation)
    }
    await ctx.runMutation(internal.agents.threadPullRequestRefresh.record, { conversationId, attempt, observations })
  },
})

export const record = internalMutation({
  args: { conversationId: v.id('conversations'), attempt: v.number(), observations: v.array(observationValidator) },
  handler: async (ctx, { conversationId, attempt, observations }) => {
    const conversation = await ctx.db.get(conversationId)
    if (!conversation || conversation.deletedAt !== undefined) return
    const now = Date.now()
    const byKey = new Map(observations.map(observation => [observation.key, observation]))
    let changed = false
    const pullRequests = (conversation.pullRequests ?? []).map(pr => {
      const seen = byKey.get(keyOf(pr))
      if (!seen || !pending(pr)) return pr
      if (pr.updatedAt !== undefined && seen.updatedAt !== undefined && seen.updatedAt < pr.updatedAt) return pr
      if (seen.state === pr.state && (seen.title ?? pr.title) === pr.title) return pr
      changed = true
      return {
        ...pr,
        state: seen.state,
        title: seen.title ?? pr.title,
        observedAt: now,
        ...(seen.updatedAt !== undefined ? { updatedAt: seen.updatedAt } : {}),
      }
    })

    const next = attempt + 1
    const jobId = pullRequests.some(pending) && next < MAX_ATTEMPTS
      ? await ctx.scheduler.runAfter(
          DELAYS_MINUTES[Math.min(next, DELAYS_MINUTES.length - 1)]! * 60_000,
          internal.agents.threadPullRequestRefresh.check,
          { conversationId, attempt: next },
        )
      : undefined
    await ctx.db.patch(conversationId, {
      ...(changed ? { pullRequests } : {}),
      pullRequestRefreshJobId: jobId,
    })
  },
})

/** One-off: start checks for every agent thread whose recorded PRs are still open or drafts. */
export const backfill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('conversations').paginate({ cursor: cursor ?? null, numItems: 200 })
    let started = 0
    for (const conversation of page.page) {
      if (conversation.deletedAt !== undefined || !conversation.pullRequests?.some(pending)) continue
      await scheduleThreadPullRequestRefresh(ctx, conversation._id, conversation.pullRequests)
      started += 1
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.agents.threadPullRequestRefresh.backfill, { cursor: page.continueCursor })
    }
    return { started, done: page.isDone }
  },
})
