import { v } from 'convex/values'
import { mutation, type MutationCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { requireServerSecret } from '../lib/auth'
import { requireConversationAccess } from './directMessages'
import { recordConversationEvent } from './events'

const terminal = (status: string) => ['completed', 'failed', 'cancelled'].includes(status)
const RECENT_RUN_SCAN = 50

export async function enqueueNativeTurn(ctx: Pick<MutationCtx, 'db'>, run: Doc<'conversationAgentRuns'>) {
  const existing = await ctx.db.query('agentConversationTurnQueue').withIndex('by_deliveryAgentRunId', q => q.eq('deliveryAgentRunId', run._id)).unique()
  if (existing) return existing
  if (run.executionEngine !== 'overlay_harness' || !run.agentId) return null
  const conversation = await ctx.db.get(run.conversationId)
  if (!conversation?.workspaceId) return null
  // Only assignment threads take turns one at a time. Other conversations (including Chief and default-agent DMs)
  // keep starting turns directly, as they did before assignments existed.
  const assignment = await ctx.db.query('agentAssignments').withIndex('by_conversationId', q => q.eq('conversationId', run.conversationId)).unique()
  if (!assignment) return null
  const trigger = run.userMessageId ? await ctx.db.get(run.userMessageId) : null
  // An agent that asks another in this thread waits for the answer, so the answer can't wait for that agent's turn.
  const askedHere = trigger?.authorKind === 'agent' && trigger.parts?.some(part => part.type === 'data-agent-lineage'
    && 'data' in part && part.data?.askedInTurnId && part.data.parentConversationId === run.conversationId)
  if (askedHere) return null
  const attempt = trigger?.turnId ? await ctx.db.query('agentAssignmentAttempts').withIndex('by_conversationId_questionTurnId', q =>
    q.eq('conversationId', run.conversationId).eq('questionTurnId', trigger.turnId!)).unique() : null
  const now = Date.now()
  const id = await ctx.db.insert('agentConversationTurnQueue', { conversationId: run.conversationId,
    deliveryAgentRunId: run._id, requesterUserId: run.userId, workspaceId: conversation.workspaceId,
    attemptId: attempt?.attemptId, state: 'pending', generation: 0, attempts: 0, nextAttemptAt: now,
    authorityPolicyVersion: assignment?.authorityPolicyVersion ?? 0, agentId: run.agentId,
    initiatorPrincipalId: run.initiatorPrincipalId ?? run.userId,
    createdAt: run.createdAt, updatedAt: now })
  return await ctx.db.get(id)
}

async function isPublished(ctx: Pick<MutationCtx, 'db'>, row: Doc<'agentConversationTurnQueue'>) {
  const delivery = await ctx.db.get(row.deliveryAgentRunId)
  if (!delivery) return true
  const message = await ctx.db.get(delivery.assistantMessageId)
  return terminal(delivery.status) && (!message || message.deletedAt !== undefined || message.status !== 'generating')
}

export async function acquireNativeTurn(ctx: Pick<MutationCtx, 'db'>, delivery: Doc<'conversationAgentRuns'>, serverSecret: string, memoryEnabled?: boolean) {
  const item = await enqueueNativeTurn(ctx, delivery)
  if (!item) return true
  if (item.requesterUserId !== delivery.userId || item.agentId !== delivery.agentId
    || item.initiatorPrincipalId !== (delivery.initiatorPrincipalId ?? delivery.userId)) {
    throw new Error('NATIVE_TURN_IDENTITY_CHANGED')
  }
  if (terminal(delivery.status) || item.state === 'settled' || item.state === 'cancelled') return false
  if (item.memoryEnabled === undefined && memoryEnabled !== undefined) await ctx.db.patch(item._id, { memoryEnabled })
  const owners = await ctx.db.query('agentConversationTurnQueue').withIndex('by_conversationId_state', q =>
    q.eq('conversationId', item.conversationId).eq('state', 'claimed')).collect()
  for (const owner of owners) {
    if (await isPublished(ctx, owner)) await ctx.db.patch(owner._id, { state: 'settled', updatedAt: Date.now() })
    else return owner._id === item._id
  }
  // A run started outside the queue still owns the thread. Only recent runs can still be running, so the scan is
  // bounded however long the conversation's history is.
  const legacy = await ctx.db.query('conversationAgentRuns').withIndex('by_conversationId_createdAt', q => q.eq('conversationId', item.conversationId))
    .order('desc').take(RECENT_RUN_SCAN)
  for (const run of legacy.filter(row => row._id !== delivery._id && !terminal(row.status) && Boolean(row.workflowRunId))) {
    const queued = await ctx.db.query('agentConversationTurnQueue').withIndex('by_deliveryAgentRunId', q => q.eq('deliveryAgentRunId', run._id)).unique()
    if (!queued || queued.state === 'claimed') return false
  }
  const pending = await ctx.db.query('agentConversationTurnQueue').withIndex('by_conversationId_state', q =>
    q.eq('conversationId', item.conversationId).eq('state', 'pending')).collect()
  for (const head of pending) {
    if (await isPublished(ctx, head)) {
      await ctx.db.patch(head._id, { state: 'settled', updatedAt: Date.now() })
      continue
    }
    try {
      await requireConversationAccess(ctx, { actorUserId: head.requesterUserId, conversationId: head.conversationId,
        workspaceId: head.workspaceId, serverSecret })
    } catch {
      await ctx.db.patch(head._id, { state: 'cancelled', generation: head.generation + 1, updatedAt: Date.now() })
      const denied = await ctx.db.get(head.deliveryAgentRunId)
      if (denied?.status === 'queued' && !denied.workflowRunId) await ctx.db.patch(denied._id, {
        status: 'waiting_for_authorization', updatedAt: Date.now(),
      })
      continue
    }
    if (head._id !== item._id) return false
    await ctx.db.patch(item._id, { state: 'claimed', updatedAt: Date.now() })
    return true
  }
  return false
}

type StartFailure = { code: string; message: string; retryable: boolean }

/**
 * Ends a turn that was refused before any work began, so recovery stops retrying it and the thread's next turn can
 * start. A delegated task's own turn is left to its launch intent, which ends with the run that asked for it.
 */
export async function endRefusedTurn(ctx: Pick<MutationCtx, 'db'>, delivery: Doc<'conversationAgentRuns'>, failure: StartFailure): Promise<boolean> {
  if (terminal(delivery.status) || delivery.harnessRunId || delivery.workflowRunId) return false
  const item = await ctx.db.query('agentConversationTurnQueue').withIndex('by_deliveryAgentRunId', q => q.eq('deliveryAgentRunId', delivery._id)).unique()
  if (item?.attemptId) return false
  const now = Date.now()
  await ctx.db.patch(delivery._id, { status: 'failed', failedAt: now, updatedAt: now, terminalError: failure })
  if (item && (item.state === 'pending' || item.state === 'claimed')) await ctx.db.patch(item._id, { state: 'settled', updatedAt: now })
  return true
}

/** Recovery found that a waiting turn may not start. Its reply says why, unless the first attempt already did. */
export const refuse = mutation({
  args: { serverSecret: v.string(), actorUserId: v.string(), deliveryAgentRunId: v.id('conversationAgentRuns'), content: v.string(),
    failure: v.object({ code: v.string(), message: v.string(), retryable: v.boolean() }) },
  handler: async (ctx, args): Promise<boolean> => {
    requireServerSecret(args.serverSecret)
    const delivery = await ctx.db.get(args.deliveryAgentRunId)
    if (!delivery || delivery.userId !== args.actorUserId) throw new Error('CONVERSATION_ACCESS_DENIED')
    if (!await endRefusedTurn(ctx, delivery, args.failure)) return false
    const message = await ctx.db.get(delivery.assistantMessageId)
    if (message?.status !== 'generating') return true
    await ctx.db.patch(message._id, startFailurePatch(delivery.turnId, args.content, args.failure))
    const conversation = await ctx.db.get(delivery.conversationId)
    if (conversation?.workspaceId) await recordConversationEvent(ctx, { conversationId: delivery.conversationId,
      workspaceId: conversation.workspaceId, userId: args.actorUserId, messageId: message._id, type: 'message.failed' })
    return true
  },
})

/** The error part carries a short reason, replacing the generic "No failure reason is available" line under the reply. */
export function startFailurePatch(turnId: string, content: string, failure?: StartFailure) {
  const now = Date.now()
  return {
    content,
    parts: [
      { type: 'text' as const, text: content },
      ...(failure ? [{
        type: 'data-native-agent-error' as const,
        data: { runId: turnId, code: failure.code, message: failure.message.slice(0, 2_000), retryable: failure.retryable, failedAt: now },
      }] : []),
    ],
    status: 'error' as const,
    updatedAt: now,
  }
}

export const acquire = mutation({
  args: { serverSecret: v.string(), actorUserId: v.string(), deliveryAgentRunId: v.id('conversationAgentRuns'), memoryEnabled: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const delivery = await ctx.db.get(args.deliveryAgentRunId)
    if (!delivery || delivery.userId !== args.actorUserId) throw new Error('CONVERSATION_ACCESS_DENIED')
    const conversation = await ctx.db.get(delivery.conversationId)
    if (!conversation || conversation.deletedAt !== undefined) throw new Error('CONVERSATION_ACCESS_DENIED')
    if (conversation.workspaceId === undefined) {
      if ((conversation.conversationType ?? 'personal') !== 'personal' || delivery.mode === 'room'
        || conversation.userId !== args.actorUserId) {
        throw new Error('CONVERSATION_ACCESS_DENIED')
      }
      return true
    }
    if (!conversation.workspaceId) throw new Error('CONVERSATION_ACCESS_DENIED')
    await requireConversationAccess(ctx, { ...args, conversationId: delivery.conversationId, workspaceId: conversation.workspaceId })
    return await acquireNativeTurn(ctx, delivery, args.serverSecret, args.memoryEnabled)
  },
})
