import { v } from 'convex/values'
import type { Id } from '../_generated/dataModel'
import { query } from '../_generated/server'
import { requireNativeCapability } from '../lib/nativeCapabilities'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { accessibleConversation } from '../collaboration/agentAssignments'

/** Replies looked at, newest first, and subagents listed: enough for a thread panel inside Convex's read limits. */
const RECENT_REPLIES = 20
const MAX_SUBAGENTS = 40
const MAX_TASK_LENGTH = 300
const MAX_BRIEF_LENGTH = 4_000

const subagentView = v.object({
  id: v.string(),
  task: v.string(),
  /** A named temporary agent's name and role; absent for an unnamed subagent. */
  name: v.optional(v.string()),
  role: v.optional(v.string()),
  /** The brief it was given, for "Keep as agent". */
  brief: v.string(),
  status: v.union(v.literal('running'), v.literal('completed'), v.literal('failed'), v.literal('cancelled')),
  startedAt: v.number(),
  updatedAt: v.number(),
  messageId: v.id('conversationMessages'),
})

type Status = 'running' | 'completed' | 'failed' | 'cancelled'
const STATUSES = new Set<Status>(['running', 'completed', 'failed', 'cancelled'])

function parsed(value: string): Record<string, unknown> | null {
  try {
    const result: unknown = JSON.parse(value)
    return result && typeof result === 'object' ? result as Record<string, unknown> : null
  } catch {
    return null
  }
}

function taskOf(goal: unknown): string | null {
  if (typeof goal !== 'string') return null
  const line = goal.trim().split('\n')[0]?.trim() ?? ''
  if (!line) return null
  return line.length > MAX_TASK_LENGTH ? `${line.slice(0, MAX_TASK_LENGTH - 1)}…` : line
}

/**
 * The subagents a thread's agent started in its recent replies, newest first. Work handed to another agent is an
 * assignment and is listed by `agentAssignments.forConversation` instead.
 */
export const forConversation = query({
  args: { workspaceId: v.string(), conversationId: v.string() },
  returns: v.array(subagentView),
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    await requireNativeCapability(ctx, viewer.userId, 'conversations.read')
    const conversationId = ctx.db.normalizeId('conversations', args.conversationId)
    if (!conversationId || !await accessibleConversation(ctx, viewer, args.workspaceId, conversationId)) return []

    const replies = await ctx.db.query('conversationAgentRuns')
      .withIndex('by_conversationId_createdAt', q => q.eq('conversationId', conversationId))
      .order('desc').take(RECENT_REPLIES)
    const out: Array<{ id: string; task: string; name?: string; role?: string; brief: string; status: Status; startedAt: number; updatedAt: number; messageId: Id<'conversationMessages'> }> = []
    for (const reply of replies) {
      if (!reply.harnessRunId) continue
      const children = await ctx.db.query('harnessChildren')
        .withIndex('by_runId', q => q.eq('runId', reply.harnessRunId!))
        .take(MAX_SUBAGENTS)
      const found: typeof out = []
      for (const row of children) {
        // A named child is an assignment to another agent.
        if (row.childRunId.startsWith('workspace:')) continue
        const child = parsed(row.childJson)
        const status = child?.status
        if (typeof status !== 'string' || !STATUSES.has(status as Status)) continue
        const run = await ctx.db.query('harnessRuns').withIndex('by_runId', q => q.eq('runId', row.childRunId)).unique()
        if (!run || run.parentRunId !== reply.harnessRunId) continue
        const admission = parsed(run.admissionJson)
        const task = taskOf(admission?.goal)
        if (!task) continue
        const persona = admission?.persona && typeof admission.persona === 'object' ? admission.persona as { name?: unknown; role?: unknown } : null
        found.push({
          id: row.childRunId, task, status: status as Status, startedAt: run.createdAt, updatedAt: run.updatedAt, messageId: reply.assistantMessageId,
          brief: String(admission?.goal).slice(0, MAX_BRIEF_LENGTH),
          ...(typeof persona?.name === 'string' && persona.name ? { name: persona.name } : {}),
          ...(typeof persona?.role === 'string' && persona.role ? { role: persona.role } : {}),
        })
      }
      out.push(...found.sort((a, b) => b.startedAt - a.startedAt))
      if (out.length >= MAX_SUBAGENTS) break
    }
    return out.slice(0, MAX_SUBAGENTS)
  },
})
