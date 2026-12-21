import { v } from 'convex/values'
import { query, type QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { getReadableRow } from '../lib/resourceScope'
import { requireConversationRead } from './directMessages'
import { NEEDS_YOU_LIMIT, type NeedsYouItem, type NeedsYouThread } from '../../src/shared/attention/needs-you'

/** How many tasks in review one read looks through. */
const REVIEW_SCAN = 200

const DENIED = new Set(['Unauthorized', 'UNAUTHENTICATED', 'WORKSPACE_ACCESS_DENIED'])

function threadOf(conversation: Doc<'conversations'>): NeedsYouThread {
  return {
    conversationId: conversation._id,
    title: conversation.title,
    agentId: conversation.agentId ?? null,
    conversationType: conversation.conversationType ?? 'personal',
    scope: conversation.scope ?? (conversation.conversationType === 'channel' || conversation.conversationType === 'dm' ? 'workspace' : 'personal'),
  }
}

async function blockedRuns(ctx: QueryCtx, userId: string, workspaceId: string): Promise<NeedsYouItem[]> {
  // Run questions and approvals carry chat content, so they need chat read access like the thread itself.
  try { await requireNativeCapability(ctx, userId, 'conversations.read') } catch { return [] }
  const items: NeedsYouItem[] = []
  for (const status of ['waiting_for_input', 'waiting_for_approval'] as const) {
    const runs = await ctx.db.query('conversationAgentRuns')
      .withIndex('by_userId_status', q => q.eq('userId', userId).eq('status', status))
      .take(NEEDS_YOU_LIMIT)
    for (const run of runs) {
      const conversation = await ctx.db.get(run.conversationId)
      if (!conversation || conversation.deletedAt !== undefined || conversation.workspaceId !== workspaceId) continue
      // The person must still be able to read the thread: someone removed from a channel keeps their old runs.
      try {
        await requireConversationRead(ctx, { actorUserId: userId, workspaceId, conversationId: conversation._id, native: true })
      } catch {
        continue
      }
      const thread = threadOf(conversation)
      if (status === 'waiting_for_input' && run.inputRequest) {
        items.push({ kind: 'question', id: run._id, runId: run._id, token: run.inputRequest.token,
          question: run.inputRequest.question, requestedAt: run.inputRequest.requestedAt, thread })
      } else if (status === 'waiting_for_approval' && run.approval && run.approval.requests.length > 0) {
        items.push({ kind: 'approval', id: run._id, runId: run._id, token: run.approval.token,
          requests: run.approval.requests, requestedAt: run.approval.requestedAt, thread })
      }
    }
  }
  return items
}

async function reviews(ctx: QueryCtx, userId: string, workspaceId: string): Promise<NeedsYouItem[]> {
  try { await requireNativeCapability(ctx, userId, 'work.use') } catch { return [] }
  // Tasks in review are few at any time; read them straight from the status index and keep the ones this person reviews and may read.
  const rows = await ctx.db.query('workItems')
    .withIndex('by_workspaceId_status_rank', q => q.eq('workspaceId', workspaceId).eq('status', 'review'))
    .take(REVIEW_SCAN)
  const items: NeedsYouItem[] = []
  for (const row of rows) {
    if (row.archivedAt !== undefined || (row.reviewerUserId ?? row.userId) !== userId) continue
    if (!await getReadableRow(ctx, { row, userId, workspaceId })) continue
    items.push({ kind: 'review', id: row._id, taskId: row._id, title: row.title,
      assigneePrincipalId: row.assigneePrincipalId ?? null, requestedAt: row.updatedAt })
  }
  return items
}

/**
 * What waits on the signed-in member in this workspace: their agents' blocking questions and tool approvals, longest
 * waiting first, then the tasks in review that they review, newest first. A long review backlog can fill the list, so
 * it must never push out something that is holding an agent up. Null for a caller without workspace access.
 */
export const list = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, { workspaceId }) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch (error) {
      if (error instanceof Error && DENIED.has(error.message)) return null
      throw error
    }
    const blocked = (await blockedRuns(ctx, viewer.userId, workspaceId)).sort((a, b) => a.requestedAt - b.requestedAt)
    const toReview = (await reviews(ctx, viewer.userId, workspaceId)).sort((a, b) => b.requestedAt - a.requestedAt)
    return [...blocked, ...toReview].slice(0, NEEDS_YOU_LIMIT)
  },
})
