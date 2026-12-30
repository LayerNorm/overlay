import type { Doc, Id } from '../_generated/dataModel'
import { isSharedAgentThread } from '../lib/threadAgents'
import type { MutationCtx } from '../_generated/server'
import { internal } from '../_generated/api'
import { assertNativeThreadWritable } from '../lib/nativeThreadCompatibility'
import { messagePosition } from '../lib/messagePages'
import { copyBranchPage } from '../chat/branchCopy'
import { forgetSummariesOf } from '../lib/threadSummaries'
import { ACTIVE_AGENT_RUN_STATUSES } from '../../src/shared/agents/agent-run'
import { createAgentThread } from './agentThreads'

const ACTIVE_RUN_STATUSES = new Set<string>(ACTIVE_AGENT_RUN_STATUSES)

type TurnArgs = {
  workspaceId: string
  agentId: string
  userId: string
  conversationId: Id<'conversations'>
  messageId: Id<'conversationMessages'>
}

/** The caller's own agent thread and the main-transcript message the action targets. */
async function requireOwnThreadMessage(ctx: MutationCtx, args: TurnArgs) {
  const conversation = await ctx.db.get(args.conversationId)
  if (!conversation
    || conversation.workspaceId !== args.workspaceId
    || conversation.agentId !== args.agentId
    || conversation.userId !== args.userId
    || conversation.conversationType !== 'dm'
    || conversation.isAutomation
    || conversation.deletedAt) {
    throw new Error('THREAD_NOT_FOUND')
  }
  const message = await ctx.db.get(args.messageId)
  if (!message
    || message.conversationId !== conversation._id
    || message.threadRootMessageId
    || message.deletedAt) {
    throw new Error('MESSAGE_NOT_FOUND')
  }
  return { conversation, message }
}

/**
 * The person's message that started an agent reply. A started turn records it on
 * its run; a reply that failed to start has no run, so its turn id
 * (`agent_<messageId>_<agentId>`) names the message instead.
 */
async function resolveTurnTrigger(
  ctx: MutationCtx,
  conversation: Doc<'conversations'>,
  message: Doc<'conversationMessages'>,
): Promise<Doc<'conversationMessages'> | null> {
  if (message.authorKind === 'human') return message
  const run = await ctx.db.query('conversationAgentRuns')
    .withIndex('by_assistantMessageId', q => q.eq('assistantMessageId', message._id)).unique()
  if (run?.userMessageId) return await ctx.db.get(run.userMessageId)
  const prefix = 'agent_'
  const suffix = `_${conversation.agentId}`
  if (!message.turnId?.startsWith(prefix) || !message.turnId.endsWith(suffix)) return null
  const triggerId = ctx.db.normalizeId('conversationMessages', message.turnId.slice(prefix.length, -suffix.length))
  return triggerId ? await ctx.db.get(triggerId) : null
}

/** How far after a message its agents' questions to each other are looked for. */
const EXCHANGE_ROWS = 200

/** Every agent's reply to a message, the questions those turns asked other agents in this thread, and their answers. */
async function repliesWithQuestions(
  ctx: MutationCtx,
  conversationId: Id<'conversations'>,
  trigger: Doc<'conversationMessages'>,
): Promise<Doc<'conversationMessages'>[]> {
  const repliesTo = (messageId: Id<'conversationMessages'>) => ctx.db.query('conversationMessages')
    .withIndex('by_conversationId_turnId_role', q => q.eq('conversationId', conversationId)
      .gte('turnId', `agent_${messageId}_`).lt('turnId', `agent_${messageId}\``))
    .collect()
  const questions = (await ctx.db.query('conversationMessages')
    .withIndex('by_conversationId_createdAt', q => q.eq('conversationId', conversationId).gte('createdAt', trigger.createdAt))
    .take(EXCHANGE_ROWS))
    .filter(row => row.authorKind === 'agent' && row.turnId?.startsWith('post_'))
  const found = await repliesTo(trigger._id)
  for (let index = 0; index < found.length; index++) {
    const asked = questions.filter(row => row.parts?.some(part => part.type === 'data-agent-lineage'
      && 'data' in part && part.data?.askedInTurnId === found[index]!.turnId))
    for (const question of asked) if (!found.includes(question)) found.push(question, ...await repliesTo(question._id))
  }
  return found
}

/**
 * Removes one exchange from an agent thread, the way deleting a turn works in a
 * chat: the person's message, every agent reply to it, and what those agents asked each other here. Refuses while a reply
 * is still being written, because the run would keep writing into a deleted row.
 */
export async function deleteAgentThreadTurn(ctx: MutationCtx, args: TurnArgs) {
  const { conversation, message } = await requireOwnThreadMessage(ctx, args)
  const trigger = await resolveTurnTrigger(ctx, conversation, message)
  const replies = trigger ? await repliesWithQuestions(ctx, conversation._id, trigger) : []
  const rows = [
    ...(trigger && trigger.conversationId === conversation._id && !trigger.deletedAt ? [trigger] : []),
    ...replies.filter(reply => !reply.deletedAt),
  ]
  if (!rows.some(row => row._id === message._id)) rows.push(message)
  await assertNativeThreadWritable(ctx, conversation)
  for (const row of rows) {
    if (row.status === 'generating') throw new Error('TURN_IN_PROGRESS')
    const run = await ctx.db.query('conversationAgentRuns')
      .withIndex('by_assistantMessageId', q => q.eq('assistantMessageId', row._id)).unique()
    if (run && ACTIVE_RUN_STATUSES.has(run.status)) throw new Error('TURN_IN_PROGRESS')
  }
  const now = Date.now()
  await forgetSummariesOf(ctx, rows)
  for (const row of rows) {
    await ctx.db.patch(row._id, { content: '', parts: [], deletedAt: now, updatedAt: now })
    await ctx.runMutation(internal.knowledge.knowledge.purgeKnowledgeSource, {
      sourceKind: 'message',
      sourceId: row._id,
    })
  }
  return { deletedMessageIds: rows.map(row => row._id) }
}

/**
 * Starts a new thread with the same agent holding a copy of this thread's main
 * transcript up to and including the chosen message, like branching a chat.
 * Side-thread replies, deleted rows and replies still being written are left out.
 */
export async function branchAgentThread(ctx: MutationCtx, args: TurnArgs) {
  const { conversation, message } = await requireOwnThreadMessage(ctx, args)
  const branch = await createAgentThread(ctx, {
    workspaceId: args.workspaceId,
    agentId: args.agentId,
    userId: args.userId,
    title: `${conversation.title.trim() || 'Thread'} branch`,
    // A branch of a thread the workspace cannot read stays private: copying it never widens who reads the transcript.
    ...(await isSharedAgentThread(ctx, conversation) ? {} : { privateToStarter: true as const }),
  })
  const now = Date.now()
  await copyBranchPage(ctx, {
    sourceId: conversation._id, branchId: branch.conversationId, userId: args.userId, kind: 'agent',
    newest: { ...messagePosition(message), inclusive: true },
  })
  // It starts on the computer and in the folder the thread had at that message, with the changes made before it.
  const changes = conversation.folderChanges ?? []
  const later = changes.find(change => change.at > message.createdAt)
  const computer = changes.find(change => change.at > message.createdAt && change.computer)?.computer?.from ?? conversation.work?.computer
  const kept = changes.filter(change => change.at <= message.createdAt)
  await ctx.db.patch(branch.conversationId, {
    lastModified: now, updatedAt: now,
    ...(conversation.work ? { work: { ...(computer ? { computer } : {}), folders: later ? later.from : conversation.work.folders } } : {}),
    ...(kept.length ? { folderChanges: kept } : {}),
  })
  return branch
}
