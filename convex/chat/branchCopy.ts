import { v } from 'convex/values'
import { internalMutation, type MutationCtx } from '../_generated/server'
import { internal } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import { messagePosition, readMessagePage } from '../lib/messagePages'
import { hydrateRemoteMessages } from '../lib/remoteMessageText'
import { forgetThreadSummaries } from '../lib/threadSummaries'
import { AI_THREAD_PAGE_MESSAGES } from '@/shared/chat/transcript-limits'
import type { PageEdge } from '@/shared/chat/message-position'

type Message = Doc<'conversationMessages'>
type Copy = {
  sourceId: Id<'conversations'>
  branchId: Id<'conversations'>
  /** Whose branch it is. Copying stops if either conversation stops being theirs. */
  userId: string
  kind: 'personal' | 'agent'
  /** Copies this far back from here. */
  newest: PageEdge
}

/** A chat copies everything. An agent thread leaves out deleted rows, unfinished replies and other people's notes. */
function isCopied(kind: Copy['kind'], message: Message): boolean {
  if (kind === 'personal') return message.role === 'user' || message.role === 'assistant'
  return !message.deletedAt && message.status !== 'generating'
    && (message.authorKind === 'human' || message.authorKind === 'agent')
}

/**
 * Copies one page into a branch and schedules the page before it. The newest page is copied with the branch itself, so
 * the conversation can continue at once; older ones arrive in the background, however long the thread is. Each page and
 * the next one's schedule are saved together, so nothing is copied twice or left out if Convex retries.
 */
export async function copyBranchPage(ctx: MutationCtx, copy: Copy): Promise<void> {
  const { sourceId, branchId, userId, kind, newest } = copy
  const page = await readMessagePage(ctx, kind === 'personal'
    ? { timeline: 'all', conversationId: sourceId } : { timeline: 'room', conversationId: sourceId },
  { direction: 'older', newest, limit: AI_THREAD_PAGE_MESSAGES })
  let rows = page.messages
  if (!page.complete) {
    // Copies are saved oldest first, which keeps messages with the same time in order. So never split them across pages.
    const last = rows.at(-1)!.createdAt
    const whole = rows.filter(row => row.createdAt !== last)
    if (whole.length) rows = whole
  }
  const now = Date.now()
  for (const row of (await hydrateRemoteMessages(ctx, rows.filter(message => isCopied(kind, message)))).reverse()) {
    const parts = row.parts?.filter(part => part.type === 'text' || part.type === 'file')
    const isReply = kind === 'personal' ? row.role === 'assistant' : row.authorKind === 'agent'
    const content = row.content?.trim() || (isReply ? '[Response]' : '[Message]')
    const messageId = await ctx.db.insert('conversationMessages', {
      conversationId: branchId, userId, turnId: row.turnId, role: row.role, mode: row.mode ?? 'act',
      content, contentType: row.contentType ?? 'text', parts: parts?.length ? parts : [{ type: 'text', text: content }],
      modelId: row.modelId, replyToTurnId: row.replyToTurnId, replySnippet: row.replySnippet,
      ...(kind === 'personal' ? { variantIndex: row.variantIndex }
        : { authorKind: row.authorKind, authorPrincipalId: row.authorPrincipalId }),
      status: 'completed', createdAt: row.createdAt, updatedAt: now,
    })
    await ctx.scheduler.runAfter(0, internal.knowledge.knowledge.reindexMessageInternal, { messageId })
  }
  // A summary written while this was still copying doesn't include these messages.
  await forgetThreadSummaries(ctx, branchId)
  const oldest = rows.at(-1)
  if (page.complete || !oldest) return
  await ctx.scheduler.runAfter(0, internal.chat.branchCopy.copyNextPage, {
    sourceId, branchId, userId, kind, newest: { ...messagePosition(oldest), inclusive: false },
  })
}

export const copyNextPage = internalMutation({
  args: {
    sourceId: v.id('conversations'), branchId: v.id('conversations'), userId: v.string(),
    kind: v.union(v.literal('personal'), v.literal('agent')),
    newest: v.object({ createdAt: v.number(), insertedAt: v.number(), inclusive: v.boolean() }),
  },
  handler: async (ctx, args) => {
    const [source, branch] = await Promise.all([ctx.db.get(args.sourceId), ctx.db.get(args.branchId)])
    const theirs = (conversation: Doc<'conversations'> | null) => conversation
      && !conversation.deletedAt && conversation.userId === args.userId
    if (theirs(source) && theirs(branch) && source!.workspaceId === branch!.workspaceId) await copyBranchPage(ctx, args)
  },
})
