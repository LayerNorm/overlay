import { v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import { mutation, query, type QueryCtx } from '../_generated/server'
import { requireConversationAccess } from '../collaboration/directMessages'
import { requireServerSecret } from '../lib/auth'
import { readMessageContent } from '../lib/remoteMessageText'
import { threadPosition } from '../lib/threadSummaries'
import { sanitizeUiMessagesForModelApi } from '../../src/shared/chat/sanitize-ui-messages-for-model'
import {
  clipToTokens,
  compareThreadPositions,
  estimateTextTokens,
  safeTextEnd,
  THREAD_LOOKUP_EXCERPT_CHARS,
  THREAD_LOOKUP_MESSAGE_CHARS,
  THREAD_LOOKUP_PAGE_CHARS,
  THREAD_LOOKUP_PAGE_MESSAGES,
  THREAD_MESSAGE_MAX_CHARS,
  THREAD_READ_MAX_BYTES,
  THREAD_READ_MAX_ROWS,
  THREAD_SEARCH_PAGE_MATCHES,
  THREAD_SEARCH_QUERY_MAX_CHARS,
  THREAD_SUMMARY_BATCH_MAX_TOKENS,
  THREAD_SUMMARY_CLAIM_MS,
  THREAD_SUMMARY_MAX_CHARS,
  threadSummaryScopeKey,
  type ThreadHistoryRow,
  type ThreadPosition,
} from '../../src/shared/chat/thread-memory'

/**
 * What a cloud agent remembers of its own thread. Only the Overlay server calls these. The ids come from the run it is
 * executing, never from a model, and every call checks access again.
 */

type Message = Doc<'conversationMessages'>
type Db = Pick<QueryCtx, 'db'>

const threadArgs = {
  serverSecret: v.string(),
  actorUserId: v.string(),
  workspaceId: v.string(),
  conversationId: v.id('conversations'),
  threadRootMessageId: v.optional(v.id('conversationMessages')),
}
const positionValidator = v.object({ createdAt: v.number(), creationTime: v.number() })

type ThreadArgs = {
  serverSecret: string
  actorUserId: string
  workspaceId: string
  conversationId: Id<'conversations'>
  threadRootMessageId?: Id<'conversationMessages'>
}

type Thread = {
  conversationId: Id<'conversations'>
  personal: boolean
  /** The message a reply thread hangs from. It is the first message of that thread. */
  root: Message | null
}

/**
 * The same rule as reading the thread on screen. A personal chat belongs to its owner, and any other conversation needs
 * an active participant in its workspace. A reply thread must start from a message in this conversation.
 */
async function requireThread(ctx: QueryCtx, args: ThreadArgs): Promise<Thread> {
  requireServerSecret(args.serverSecret)
  const conversation = await ctx.db.get(args.conversationId)
  const personal = (conversation?.conversationType ?? 'personal') === 'personal'
  if (!conversation || conversation.deletedAt) throw new Error('CONVERSATION_ACCESS_DENIED')
  if (personal && conversation.workspaceId === undefined) {
    // Chats from before workspaces have no workspace, and only their owner can read them.
    if (conversation.userId !== args.actorUserId) throw new Error('CONVERSATION_ACCESS_DENIED')
  } else {
    await requireConversationAccess(ctx, args)
  }
  if (!args.threadRootMessageId) return { conversationId: conversation._id, personal, root: null }
  const root = await ctx.db.get(args.threadRootMessageId)
  if (!root || root.conversationId !== conversation._id) throw new Error('INVALID_THREAD_ROOT')
  return { conversationId: conversation._id, personal, root }
}

function inThread(thread: Thread, message: Message | null): message is Message {
  if (!message || message.conversationId !== thread.conversationId) return false
  return thread.root
    ? message._id === thread.root._id || message.threadRootMessageId === thread.root._id
    : message.threadRootMessageId === undefined
}

/** The thread's messages older than `before`, newest first. Reads only as many rows as the caller consumes. */
async function* newestFirst(ctx: Db, thread: Thread, before?: ThreadPosition): AsyncGenerator<Message> {
  const { conversationId, root } = thread
  const rows = () => ctx.db.query('conversationMessages')
  if (before) {
    yield* rows().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
      .eq('conversationId', conversationId).eq('threadRootMessageId', root?._id)
      .eq('createdAt', before.createdAt).lt('_creationTime', before.creationTime)).order('desc')
    yield* rows().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
      .eq('conversationId', conversationId).eq('threadRootMessageId', root?._id)
      .lt('createdAt', before.createdAt)).order('desc')
  } else {
    yield* rows().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
      .eq('conversationId', conversationId).eq('threadRootMessageId', root?._id)).order('desc')
  }
  if (root && (!before || compareThreadPositions(threadPosition(root), before) < 0)) yield root
}

/** The thread's messages newer than `after`, oldest first. */
async function* oldestFirst(ctx: Db, thread: Thread, after?: ThreadPosition): AsyncGenerator<Message> {
  const { conversationId, root } = thread
  const rows = () => ctx.db.query('conversationMessages')
  if (root && (!after || compareThreadPositions(threadPosition(root), after) > 0)) yield root
  if (after) {
    yield* rows().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
      .eq('conversationId', conversationId).eq('threadRootMessageId', root?._id)
      .eq('createdAt', after.createdAt).gt('_creationTime', after.creationTime)).order('asc')
    yield* rows().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
      .eq('conversationId', conversationId).eq('threadRootMessageId', root?._id)
      .gt('createdAt', after.createdAt)).order('asc')
  } else {
    yield* rows().withIndex('by_conversationId_threadRootMessageId_createdAt', q => q
      .eq('conversationId', conversationId).eq('threadRootMessageId', root?._id)).order('asc')
  }
}

/**
 * The text and files a model may see. Room agents see a message's text. Personal chats also keep what each tool returned
 * in that message, in short, so a call and its result are always one unit.
 */
async function readRow(ctx: Db, thread: Thread, message: Message): Promise<{ content: string; files?: ThreadHistoryRow['files'] }> {
  if (!thread.personal || message.remoteTextStored || !message.parts?.length) {
    return { content: await readMessageContent(ctx, message, THREAD_MESSAGE_MAX_CHARS) }
  }
  const [clean] = sanitizeUiMessagesForModelApi([{ id: message._id, role: message.role, parts: message.parts as never }])
  const content = (clean?.parts ?? []).flatMap(part => part.type === 'text' ? [part.text] : []).join('\n\n')
  const files = (clean?.parts ?? []).flatMap(part => {
    if (part.type !== 'file') return []
    const filename = part.filename ?? (part as { fileName?: string }).fileName
    return [{ url: part.url, mediaType: part.mediaType, ...(filename ? { filename } : {}) }]
  })
  return { content: content || (files.length ? '' : message.content), ...(files.length ? { files } : {}) }
}

async function historyRow(ctx: Db, thread: Thread, message: Message): Promise<ThreadHistoryRow> {
  const { content, files } = await readRow(ctx, thread, message)
  return {
    id: message._id,
    position: threadPosition(message),
    role: message.role,
    turnId: message.turnId,
    content,
    ...(files ? { files } : {}),
    ...(message.authorKind ? { authorKind: message.authorKind } : {}),
    ...(message.authorPrincipalId ? { authorPrincipalId: message.authorPrincipalId } : {}),
    ...(message.modelId ? { modelId: message.modelId } : {}),
    ...(message.status ? { status: message.status } : {}),
  }
}

/** How much of the platform's read limit a row uses. Text kept in its own rows is counted before it is read. */
function rowBytes(message: Message): number {
  return JSON.stringify(message).length + (message.remoteTextStored ? message.remoteTextStored.chunks * 32 * 1024 : 0)
}

function isInView(message: Message, replyModelId: string | undefined): boolean {
  return replyModelId === undefined || message.role === 'user' || message.modelId === replyModelId
}

async function findSummary(ctx: Db, thread: Thread, replyModelId: string | undefined) {
  const scopeKey = threadSummaryScopeKey({ threadRootMessageId: thread.root?._id, replyModelId })
  const row = await ctx.db.query('threadSummaries').withIndex('by_conversationId_scopeKey', q => q
    .eq('conversationId', thread.conversationId).eq('scopeKey', scopeKey)).unique()
  return { row, scopeKey }
}

/** One page of the thread, newest first. The newest page also brings the saved summary. */
export const readHistory = query({
  args: { ...threadArgs, replyModelId: v.optional(v.string()), before: v.optional(positionValidator) },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args)
    const rows: ThreadHistoryRow[] = []
    let next: ThreadPosition | null = null
    let bytes = 0
    let rowsRead = 0
    for await (const message of newestFirst(ctx, thread, args.before)) {
      rowsRead += 1
      bytes += rowBytes(message)
      if (!message.deletedAt && isInView(message, args.replyModelId)) rows.push(await historyRow(ctx, thread, message))
      if (rowsRead >= THREAD_READ_MAX_ROWS || bytes >= THREAD_READ_MAX_BYTES) {
        next = threadPosition(message)
        break
      }
    }
    if (args.before) return { rows, next, rowsRead }
    const { row } = await findSummary(ctx, thread, args.replyModelId)
    return {
      rows, next, rowsRead,
      summary: row?.through && row.summary ? { text: row.summary, through: row.through } : null,
      summaryClaimed: Boolean(row?.claim && row.claim.expiresAt > Date.now()),
    }
  },
})

/**
 * Takes the next batch of messages to summarize: the oldest ones after the saved boundary, no later than `until`. The
 * boundary is always read here, so messages already summarized are never read again. Only one writer holds a claim at
 * a time, so agents answering the same message do not all pay for the same summary. A reply that is still being written
 * ends the batch, because its text will change.
 */
export const claimSummaryBatch = mutation({
  args: {
    ...threadArgs,
    replyModelId: v.optional(v.string()),
    claimId: v.string(),
    until: positionValidator,
    maxTokens: v.number(),
  },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args)
    const now = Date.now()
    const { row: saved, scopeKey } = await findSummary(ctx, thread, args.replyModelId)
    if (saved?.lastClaimId === args.claimId) return null
    if (saved?.claim && saved.claim.id !== args.claimId && saved.claim.expiresAt > now) return null

    const maxTokens = Math.max(1, Math.min(THREAD_SUMMARY_BATCH_MAX_TOKENS, Math.floor(args.maxTokens)))
    const rows: ThreadHistoryRow[] = []
    let through: ThreadPosition | null = null
    let tokens = 0
    let bytes = 0
    let rowsRead = 0
    let more = false
    for await (const message of oldestFirst(ctx, thread, saved?.through)) {
      const position = threadPosition(message)
      if (compareThreadPositions(position, args.until) > 0 || (message.status === 'generating' && !message.deletedAt)) break
      if (rowsRead >= THREAD_READ_MAX_ROWS || bytes >= THREAD_READ_MAX_BYTES) {
        more = true
        break
      }
      rowsRead += 1
      bytes += rowBytes(message)
      if (!message.deletedAt && isInView(message, args.replyModelId)) {
        const row = await historyRow(ctx, thread, message)
        const rowTokens = estimateTextTokens(row.content)
        if (rows.length > 0 && tokens + rowTokens > maxTokens) {
          more = true
          break
        }
        tokens += rowTokens
        rows.push({ ...row, content: clipToTokens(row.content, maxTokens, '[The middle of this long message was left out of the summary.]') })
      }
      through = position
    }
    if (!through) return null
    const next = rows.length === 0
      // Everything in the range was deleted or is not in this view, so the summary already says what it should.
      ? { through, claim: undefined, lastClaimId: args.claimId, updatedAt: now }
      : { claim: { id: args.claimId, expiresAt: now + THREAD_SUMMARY_CLAIM_MS, through }, updatedAt: now }
    if (saved) await ctx.db.patch(saved._id, next)
    else await ctx.db.insert('threadSummaries', { conversationId: thread.conversationId, scopeKey, summary: '', ...next })
    return { previousSummary: saved?.summary ?? '', rows, more }
  },
})

/**
 * Saves the summary for a claimed batch. The boundary comes from the claim, never from the caller. The claim is gone if
 * a message in the batch changed, if the conversation was deleted, or if another writer took over, so a late or stale
 * writer can never replace a newer summary, move the boundary back, or bring back deleted text.
 */
export const saveSummary = mutation({
  args: { ...threadArgs, replyModelId: v.optional(v.string()), claimId: v.string(), summary: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args)
    const summary = args.summary.trim()
    if (!summary || summary.length > THREAD_SUMMARY_MAX_CHARS) throw new Error('INVALID_THREAD_SUMMARY')
    const { row } = await findSummary(ctx, thread, args.replyModelId)
    if (row?.lastClaimId === args.claimId) return true
    if (!row?.claim || row.claim.id !== args.claimId) return false
    await ctx.db.patch(row._id, {
      summary, through: row.claim.through, claim: undefined, lastClaimId: args.claimId, updatedAt: Date.now(),
    })
    return true
  },
})

async function authorNames(ctx: Db, messages: readonly Message[]): Promise<Map<string, string>> {
  const ids = [...new Set(messages.flatMap(message => message.authorPrincipalId ? [message.authorPrincipalId] : []))]
  const names = new Map<string, string>()
  for (const principalId of ids) {
    const principal = await ctx.db.query('workspacePrincipals')
      .withIndex('by_principalId', q => q.eq('principalId', principalId)).unique()
    if (principal?.displayName) names.set(principalId, principal.displayName)
  }
  return names
}

function lookupAuthor(message: Message, names: Map<string, string>): string {
  return message.importedAuthorName
    ?? (message.authorPrincipalId ? names.get(message.authorPrincipalId) : undefined)
    ?? (message.role === 'assistant' ? 'Assistant' : 'User')
}

function lookupText(row: { content: string; files?: ThreadHistoryRow['files'] }): string {
  return [row.content, ...(row.files ?? []).map(file => `[File: ${file.filename ?? file.mediaType}]`)].filter(Boolean).join('\n')
}

function canLookUp(message: Message): boolean {
  return !message.deletedAt && message.status !== 'generating'
}

/** The part of a message around the first search word it contains, or its start. */
function excerptAround(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase()
  const found = terms.map(term => lower.indexOf(term)).filter(index => index >= 0)
  const first = found.length ? Math.min(...found) : 0
  const start = safeTextEnd(text, Math.max(0, first - THREAD_LOOKUP_EXCERPT_CHARS / 4))
  return text.slice(start, safeTextEnd(text, Math.min(text.length, start + THREAD_LOOKUP_EXCERPT_CHARS)))
}

const searchWords = (value: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Searches the words of this thread's original messages, best match first. */
export const search = query({
  args: { ...threadArgs, query: v.string(), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args)
    const words = args.query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_CHARS)
    const terms = searchWords(words)
    if (!terms.length) return { matches: [], nextCursor: null }
    const page = await ctx.db.query('conversationMessages')
      .withSearchIndex('search_content', q => q.search('content', words)
        .eq('conversationId', thread.conversationId).eq('threadRootMessageId', thread.root?._id))
      .paginate({ cursor: args.cursor ?? null, numItems: THREAD_SEARCH_PAGE_MATCHES })
    const found = page.page.filter(message => canLookUp(message) && inThread(thread, message))
    // The root has no thread of its own in the index, so it is checked here.
    if (thread.root && !args.cursor && canLookUp(thread.root)) {
      const rootWords = new Set(searchWords(thread.root.content))
      if (terms.some(term => rootWords.has(term))) found.unshift(thread.root)
    }
    const names = await authorNames(ctx, found)
    const matches = []
    for (const message of found) {
      // For text kept in its own rows, the index holds the opening preview, so that is what matched.
      const text = message.remoteTextStored ? message.content : lookupText(await readRow(ctx, thread, message))
      matches.push({
        messageId: message._id, at: message.createdAt, from: lookupAuthor(message, names), excerpt: excerptAround(text, terms),
      })
    }
    return { matches, nextCursor: page.isDone ? null : page.continueCursor }
  },
})

/** Reads this thread's original messages in order, from either end or from a position. */
export const read = query({
  args: {
    ...threadArgs,
    direction: v.union(v.literal('older'), v.literal('newer')),
    from: v.optional(positionValidator),
  },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args)
    const found: Message[] = []
    const texts: string[] = []
    let next: ThreadPosition | null = null
    let bytes = 0
    let rowsRead = 0
    let chars = 0
    const source = args.direction === 'older' ? newestFirst(ctx, thread, args.from) : oldestFirst(ctx, thread, args.from)
    for await (const message of source) {
      rowsRead += 1
      bytes += rowBytes(message)
      if (canLookUp(message)) {
        const text = lookupText(await readRow(ctx, thread, message))
        if (text.trim()) {
          found.push(message)
          texts.push(text)
          chars += Math.min(text.length, THREAD_LOOKUP_EXCERPT_CHARS)
        }
      }
      if (found.length >= THREAD_LOOKUP_PAGE_MESSAGES || chars >= THREAD_LOOKUP_PAGE_CHARS - THREAD_LOOKUP_EXCERPT_CHARS
        || rowsRead >= THREAD_READ_MAX_ROWS || bytes >= THREAD_READ_MAX_BYTES) {
        next = threadPosition(message)
        break
      }
    }
    const names = await authorNames(ctx, found)
    const messages = found.map((message, index) => {
      const text = texts[index]!
      const end = safeTextEnd(text, Math.min(text.length, THREAD_LOOKUP_EXCERPT_CHARS))
      return {
        messageId: message._id, at: message.createdAt, from: lookupAuthor(message, names), text: text.slice(0, end),
        ...(end < text.length ? { nextOffset: end, messageChars: text.length } : {}),
      }
    })
    return { messages, next }
  },
})

/** Reads one original message a part at a time, with the positions to read its neighbors from. */
export const readMessage = query({
  args: { ...threadArgs, messageId: v.string(), offset: v.number() },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args)
    // The id can come from a model. Anything that is not a readable message in this thread reads as missing.
    const messageId = ctx.db.normalizeId('conversationMessages', args.messageId)
    const message = messageId ? await ctx.db.get(messageId) : null
    if (!inThread(thread, message) || !canLookUp(message)) return null
    const offset = Number.isFinite(args.offset) ? Math.max(0, Math.floor(args.offset)) : 0
    const text = message.remoteTextStored
      ? await readMessageContent(ctx, message, offset + THREAD_LOOKUP_MESSAGE_CHARS + 1)
      : lookupText(await readRow(ctx, thread, message))
    const start = safeTextEnd(text, Math.min(offset, text.length))
    const end = safeTextEnd(text, Math.min(text.length, start + THREAD_LOOKUP_MESSAGE_CHARS))
    const names = await authorNames(ctx, [message])
    return {
      messageId: message._id, at: message.createdAt, from: lookupAuthor(message, names), text: text.slice(start, end),
      ...(end < text.length ? { nextOffset: end } : {}),
      position: threadPosition(message),
    }
  },
})
