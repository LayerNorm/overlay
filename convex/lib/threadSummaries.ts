import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import { compareThreadPositions, threadSummaryScopeKey, type ThreadPosition } from '../../src/shared/chat/thread-memory'

type ChangedMessage = Pick<Doc<'conversationMessages'>,
  '_id' | '_creationTime' | 'conversationId' | 'createdAt' | 'threadRootMessageId'>

export function threadPosition(message: Pick<ChangedMessage, 'createdAt' | '_creationTime'>): ThreadPosition {
  return { createdAt: message.createdAt, creationTime: message._creationTime }
}

async function summariesContaining(ctx: Pick<MutationCtx, 'db'>, message: ChangedMessage) {
  const summaries = () => ctx.db.query('threadSummaries')
  if (message.threadRootMessageId) {
    return await summaries().withIndex('by_conversationId_scopeKey', q => q.eq('conversationId', message.conversationId)
      .eq('scopeKey', threadSummaryScopeKey({ threadRootMessageId: message.threadRootMessageId }))).collect()
  }
  // A main-timeline message is in every main view (`main`, `main:<model>`; ';' sorts just after ':'), and it opens its
  // own reply thread.
  const [main, thread] = [
    await summaries().withIndex('by_conversationId_scopeKey', q => q.eq('conversationId', message.conversationId)
      .gte('scopeKey', 'main').lt('scopeKey', 'main;')).collect(),
    await summaries().withIndex('by_conversationId_scopeKey', q => q.eq('conversationId', message.conversationId)
      .eq('scopeKey', threadSummaryScopeKey({ threadRootMessageId: message._id }))).collect(),
  ]
  return [...main, ...thread]
}

/**
 * Call in the same transaction as any edit or removal of saved messages. A summary that covers one is deleted, so no
 * later turn can read what it said. A writer that has already read one loses its claim, so its save is refused. The next
 * turn summarizes what is left from the start.
 */
export async function forgetSummariesOf(ctx: Pick<MutationCtx, 'db'>, messages: readonly ChangedMessage[]): Promise<void> {
  for (const message of messages) {
    const position = threadPosition(message)
    for (const summary of await summariesContaining(ctx, message)) {
      if (summary.through && compareThreadPositions(position, summary.through) <= 0) {
        await ctx.db.delete(summary._id)
      } else if (summary.claim && compareThreadPositions(position, summary.claim.through) <= 0) {
        if (summary.through) await ctx.db.patch(summary._id, { claim: undefined })
        else await ctx.db.delete(summary._id)
      }
    }
  }
}

/** Call when a conversation is deleted, or when too many of its messages change to check one by one. */
export async function forgetThreadSummaries(ctx: Pick<MutationCtx, 'db'>, conversationId: Id<'conversations'>): Promise<number> {
  const summaries = await ctx.db.query('threadSummaries')
    .withIndex('by_conversationId_scopeKey', q => q.eq('conversationId', conversationId)).collect()
  for (const summary of summaries) await ctx.db.delete(summary._id)
  return summaries.length
}
