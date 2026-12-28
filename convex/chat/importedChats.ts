import { ConvexError, v, type Infer } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { internal } from '../_generated/api'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { requireServerSecret } from '../lib/auth'
import {
  addToImportTotals, deleteImportedChat, ownImportedChat, personalChief, removeImportedChat, retireImportedChat, type ImportOwner,
} from '../lib/importedChats'
import { ensureStorageAvailable, getStorageLimitForUser } from '../files/lib/storageQuota'
import { workspacePlanTierFor } from '../billing/planTier'
import { createAgentThread } from '../agents/agentThreads'
import { CLOUD_THREADS_NEED_PLAN } from '../../src/shared/agents/thread-work'
import { IMPORTED_MESSAGE_MAX_CHARACTERS } from '@overlay/desktop-bridge/imported-chats'

/**
 * Chats imported from other AI apps (internal/develop/chat-import.md). The person's browser reads their export file and
 * sends only the chats they chose, a few at a time. Only the person who imported a chat can see it.
 */

const source = v.union(v.literal('chatgpt'), v.literal('claude'), v.literal('gemini'), v.literal('claude-code'), v.literal('codex'))
const exportSource = v.union(v.literal('chatgpt'), v.literal('claude'), v.literal('gemini'))
const message = v.object({
  role: v.union(v.literal('user'), v.literal('assistant')), text: v.string(), at: v.union(v.number(), v.null()),
  actions: v.optional(v.array(v.string())), files: v.optional(v.array(v.string())),
})
/** Some or all of one chat's messages, starting at `from`. `messageCount` is how many the whole chat has. */
const piece = v.object({
  source, sourceId: v.string(), title: v.string(), folder: v.optional(v.string()),
  createdAt: v.number(), updatedAt: v.number(), messageCount: v.number(), from: v.number(), messages: v.array(message),
})
type Piece = Infer<typeof piece>

const MAX_PIECES = 100
const MAX_MESSAGES = 500
const KNOWN_CHATS = 10_000
const REMOVE_BATCH = 50
const SEARCH_RESULTS = 50
/** One query can read 16 MB, and a page of the longest messages is more than that. */
const PAGE_BYTES = 6_000_000
const DAY_MS = 24 * 60 * 60 * 1000
/** When a request that never got its file is worth a reminder: about when each app has usually finished. */
const REMIND_AFTER_MS = { chatgpt: 3 * DAY_MS, claude: DAY_MS, gemini: 3 * DAY_MS }

function summary(chat: Doc<'importedChats'>) {
  return {
    chatId: chat._id as string, source: chat.source, sourceId: chat.sourceId, title: chat.title, folder: chat.folder ?? null,
    createdAt: chat.createdAt, updatedAt: chat.updatedAt, messageCount: chat.messageCount,
  }
}

function checkPiece(chat: Piece) {
  const whole = Number.isInteger(chat.from) && chat.from >= 0 && Number.isInteger(chat.messageCount)
    && chat.from + chat.messages.length <= chat.messageCount
  if (!whole || !chat.sourceId || chat.sourceId.length > 200 || chat.title.length > 300 || (chat.folder?.length ?? 0) > 500
    || !Number.isFinite(chat.createdAt) || !Number.isFinite(chat.updatedAt)
    || chat.messages.some(entry => entry.text.length > IMPORTED_MESSAGE_MAX_CHARACTERS || (entry.actions?.length ?? 0) > 200
      || (entry.files?.length ?? 0) > 50 || [...entry.actions ?? [], ...entry.files ?? []].some(line => line.length > 300))) {
    throw new ConvexError('INVALID_CHAT')
  }
}

function checkSize(pieces: readonly Piece[]) {
  if (pieces.length > MAX_PIECES || pieces.reduce((sum, chat) => sum + chat.messages.length, 0) > MAX_MESSAGES) throw new ConvexError('TOO_MUCH_AT_ONCE')
  pieces.forEach(checkPiece)
}

const encoder = new TextEncoder()
function sizeOf(entry: Pick<Piece['messages'][number], 'text' | 'actions' | 'files'>): number {
  return [entry.text, ...entry.actions ?? [], ...entry.files ?? []].reduce((sum, text) => sum + encoder.encode(text).length, 0)
}

/** Writes messages at their places, replacing what was there. Returns how many bytes that added. */
async function writeMessages(ctx: MutationCtx, chat: Doc<'importedChats'>, from: number, messages: Piece['messages']): Promise<number> {
  if (messages.length === 0) return 0
  const saved = new Map((await ctx.db.query('importedChatMessages')
    .withIndex('by_chatId_position', q => q.eq('chatId', chat._id).gte('position', from).lt('position', from + messages.length)).collect())
    .map(row => [row.position, row]))
  let bytes = 0
  for (const [index, entry] of messages.entries()) {
    const position = from + index, old = saved.get(position)
    const row = { chatId: chat._id, userId: chat.userId, workspaceId: chat.workspaceId, source: chat.source, position, ...entry }
    bytes += sizeOf(entry) - (old ? sizeOf(old) : 0)
    if (old) await ctx.db.replace(old._id, row)
    else await ctx.db.insert('importedChatMessages', row)
  }
  return bytes
}

async function bySourceId(ctx: Pick<QueryCtx, 'db'>, owner: ImportOwner, chat: Pick<Piece, 'source' | 'sourceId'>) {
  const rows = await ctx.db.query('importedChats').withIndex('by_owner_source_sourceId', q =>
    q.eq('workspaceId', owner.workspaceId).eq('userId', owner.userId).eq('source', chat.source).eq('sourceId', chat.sourceId)).collect()
  return { ready: rows.find(row => row.state === 'ready') ?? null, saving: rows.find(row => row.state === 'saving') ?? null }
}

/**
 * Saves chosen chats, a few pieces at a time. A chat shows in Imported once its last piece arrives. Importing the same
 * chat again changes nothing: the source and its id there decide what is the same. A newer copy is saved beside the old
 * one and takes its place once it is whole, so an import that stops partway never mixes the two.
 */
export const save = mutation({
  args: { workspaceId: v.string(), chats: v.array(piece) },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const owner = { workspaceId: args.workspaceId, userId: viewer.userId }
    checkSize(args.chats)
    const now = Date.now()
    const totals = new Map<Piece['source'], { chats: number; sizeBytes: number }>()
    const unchanged: string[] = []
    let added = 0, updated = 0, bytes = 0
    for (const chat of args.chats) {
      const { ready, saving } = await bySourceId(ctx, owner, chat)
      if (ready && (ready.updatedAt > chat.updatedAt
        || (ready.updatedAt === chat.updatedAt && ready.messageCount === chat.messageCount))) {
        unchanged.push(chat.sourceId)
        continue
      }
      const total = totals.get(chat.source) ?? { chats: 0, sizeBytes: 0 }
      totals.set(chat.source, total)
      const drop = async (old: Doc<'importedChats'>) => {
        await retireImportedChat(ctx, old)
        if (old.state === 'ready') total.chats--
        total.sizeBytes -= old.sizeBytes
        bytes -= old.sizeBytes
      }
      let saved = saving
      // What an earlier import of another version left unfinished.
      if (saved && (saved.updatedAt !== chat.updatedAt || saved.messageCount !== chat.messageCount)) {
        await drop(saved)
        saved = null
      }
      if (!saved) {
        // Pieces are sent in order, so a later one without its chat means the person removed it meanwhile.
        if (chat.from !== 0) throw new ConvexError('IMPORT_REMOVED')
        const chatId = await ctx.db.insert('importedChats', {
          ...owner, source: chat.source, sourceId: chat.sourceId, title: chat.title, ...(chat.folder ? { folder: chat.folder } : {}),
          createdAt: chat.createdAt, updatedAt: chat.updatedAt, importedAt: now, messageCount: chat.messageCount, sizeBytes: 0, state: 'saving',
        })
        saved = (await ctx.db.get(chatId))!
        if (chat.messages.length < chat.messageCount) {
          await ctx.scheduler.runAfter(DAY_MS, internal.chat.importedChats.discardUnfinished, { chatId })
        }
      }
      const change = await writeMessages(ctx, saved, chat.from, chat.messages)
      const last = chat.from + chat.messages.length === chat.messageCount
      if (last) {
        if (ready) { await drop(ready); updated++ } else added++
        total.chats++
      }
      await ctx.db.patch(saved._id, {
        sizeBytes: saved.sizeBytes + change, ...(last ? { state: 'ready' as const, title: chat.title, importedAt: now } : {}),
      })
      bytes += change
      total.sizeBytes += change
    }
    if (bytes > 0) {
      await ensureStorageAvailable(ctx, viewer.userId, bytes).catch((error: unknown) => {
        // A plain error's message doesn't reach the browser in production.
        if (error instanceof Error && error.message.includes('storage_limit_exceeded')) throw new ConvexError('storage_limit_exceeded')
        throw error
      })
    }
    for (const [name, change] of totals) {
      await addToImportTotals(ctx, owner, name, change)
    }
    if (added + updated > 0) for (const name of new Set(args.chats.map(chat => chat.source))) await finishRequest(ctx, owner, name)
    return { added, updated, unchanged }
  },
})

/** An import that stopped partway isn't kept as a chat nobody can see. */
export const discardUnfinished = internalMutation({
  args: { chatId: v.id('importedChats') },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (chat?.state === 'saving') await removeImportedChat(ctx, chat)
  },
})

/** Which chats from an app are already imported, so the picker can say what is new. Asked once, not watched. */
export const known = query({
  args: { workspaceId: v.string(), source },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const rows = await ctx.db.query('importedChats').withIndex('by_owner_state_source_updatedAt', q =>
      q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId).eq('state', 'ready').eq('source', args.source)).order('desc').take(KNOWN_CHATS)
    return rows.map(row => ({ sourceId: row.sourceId, updatedAt: row.updatedAt, messageCount: row.messageCount }))
  },
})

/** What the person imported, what they are waiting for, and the storage it uses. Null without access. */
export const overview = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, args) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    } catch {
      return null
    }
    const [totals, requests, storageLimitBytes] = await Promise.all([
      ctx.db.query('importedChatTotals')
        .withIndex('by_owner_source', q => q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId)).collect(),
      ctx.db.query('chatExportRequests')
        .withIndex('by_owner_source', q => q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId)).collect(),
      getStorageLimitForUser(ctx, viewer.userId),
    ])
    return {
      sources: totals.filter(row => row.chats > 0).map(row => ({ source: row.source, chats: row.chats, sizeBytes: row.sizeBytes })),
      requests: requests.filter(row => row.doneAt === undefined).map(row => ({ source: row.source, requestedAt: row.requestedAt })),
      storageLimitBytes,
    }
  },
})

/** The person's imported chats, last used first. */
export const list = query({
  args: { workspaceId: v.string(), source: v.optional(source), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const rows = args.source
      ? ctx.db.query('importedChats').withIndex('by_owner_state_source_updatedAt', q =>
        q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId).eq('state', 'ready').eq('source', args.source!))
      : ctx.db.query('importedChats').withIndex('by_owner_state_updatedAt', q =>
        q.eq('workspaceId', args.workspaceId).eq('userId', viewer.userId).eq('state', 'ready'))
    const page = await rows.order('desc').paginate(args.paginationOpts)
    return { ...page, page: page.page.map(summary) }
  },
})

/** Chats whose title or text has the words, last used first. */
export const search = query({
  args: { workspaceId: v.string(), query: v.string(), source: v.optional(source) },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const words = args.query.trim().slice(0, 200)
    if (!words) return []
    const [titles, texts] = await Promise.all([
      ctx.db.query('importedChats').withSearchIndex('search_title', q => {
        const owned = q.search('title', words).eq('userId', viewer.userId).eq('workspaceId', args.workspaceId).eq('state', 'ready')
        return args.source ? owned.eq('source', args.source) : owned
      }).take(SEARCH_RESULTS),
      ctx.db.query('importedChatMessages').withSearchIndex('search_text', q => {
        const owned = q.search('text', words).eq('userId', viewer.userId).eq('workspaceId', args.workspaceId)
        return args.source ? owned.eq('source', args.source) : owned
      }).take(SEARCH_RESULTS),
    ])
    const found = new Map(titles.map(chat => [chat._id, chat]))
    for (const chatId of new Set(texts.map(row => row.chatId))) {
      if (found.has(chatId)) continue
      const chat = await ctx.db.get(chatId)
      if (chat?.state === 'ready' && chat.userId === viewer.userId) found.set(chatId, chat)
    }
    return [...found.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, SEARCH_RESULTS).map(summary)
  },
})

/** One imported chat, or null for an id that isn't one of the viewer's. Also one kept as the start of a thread. */
export const get = query({
  args: { workspaceId: v.string(), chatId: v.string() },
  handler: async (ctx, args) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    } catch {
      return null
    }
    const chat = await ownImportedChat(ctx, { workspaceId: args.workspaceId, userId: viewer.userId }, args.chatId)
    return chat && chat.state !== 'saving' ? { ...summary(chat), listed: chat.state === 'ready' } : null
  },
})

/** Oldest first, a page at a time. */
export const messages = query({
  args: { workspaceId: v.string(), chatId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const chat = await ownImportedChat(ctx, { workspaceId: args.workspaceId, userId: viewer.userId }, args.chatId)
    if (!chat) return { page: [], isDone: true, continueCursor: '' }
    const page = await ctx.db.query('importedChatMessages')
      .withIndex('by_chatId_position', q => q.eq('chatId', chat._id)).paginate({ ...args.paginationOpts, maximumBytesRead: PAGE_BYTES })
    return {
      ...page,
      page: page.page.map(row => ({
        id: row._id as string, role: row.role, text: row.text, at: row.at,
        ...(row.actions ? { actions: row.actions } : {}), ...(row.files ? { files: row.files } : {}),
      })),
    }
  },
})

/** Deletes Overlay's copy of one chat. */
export const remove = mutation({
  args: { workspaceId: v.string(), chatId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const chat = await ownImportedChat(ctx, { workspaceId: args.workspaceId, userId: viewer.userId }, args.chatId)
    if (chat) await removeImportedChat(ctx, chat)
    return null
  },
})

async function removeBatch(ctx: MutationCtx, args: ImportOwner & { source: Piece['source']; before: number }) {
  let removed = 0
  for (const state of ['ready', 'saving'] as const) {
    const rows = await ctx.db.query('importedChats').withIndex('by_owner_state_source_updatedAt', q =>
      q.eq('workspaceId', args.workspaceId).eq('userId', args.userId).eq('state', state).eq('source', args.source))
      // Chats added after the person pressed Remove stay.
      .filter(q => q.lte(q.field('importedAt'), args.before)).take(REMOVE_BATCH - removed)
    for (const row of rows) await removeImportedChat(ctx, row)
    removed += rows.length
    if (removed >= REMOVE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.chat.importedChats.finishRemoving, args)
      return
    }
  }
}

/** Deletes Overlay's copies of every chat from one app. */
export const removeAll = mutation({
  args: { workspaceId: v.string(), source },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    await removeBatch(ctx, { ...args, userId: viewer.userId, before: Date.now() })
    return null
  },
})

export const finishRemoving = internalMutation({
  args: { workspaceId: v.string(), userId: v.string(), source, before: v.number() },
  handler: async (ctx, args) => {
    await removeBatch(ctx, args)
  },
})

export const finishDeleting = internalMutation({
  args: { chatId: v.id('importedChats') },
  handler: async (ctx, args) => {
    await deleteImportedChat(ctx, args.chatId)
  },
})

/** Starts a Personal cloud thread with the person's own agent, which reads the chat first. Free has no cloud threads. */
export const continueInCloud = mutation({
  args: { workspaceId: v.string(), chatId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const owner = { workspaceId: args.workspaceId, userId: viewer.userId }
    const chat = await ownImportedChat(ctx, owner, args.chatId)
    if (!chat || chat.state !== 'ready') throw new ConvexError('CHAT_NOT_FOUND')
    if (await workspacePlanTierFor(ctx, args.workspaceId) === 'free') throw new ConvexError(CLOUD_THREADS_NEED_PLAN)
    const chief = await personalChief(ctx, owner)
    if (!chief) throw new ConvexError('AGENT_NOT_FOUND')
    const { conversationId } = await createAgentThread(ctx, { ...owner, agentId: chief.agentId, title: chat.title })
    await ctx.db.patch(conversationId, { continuedFromImport: chat._id })
    return { conversationId: conversationId as string, agentId: chief.agentId }
  },
})

/** The person's own agent, which continues an imported chat on their computer. */
export const chief = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, args) => {
    try {
      const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
      return (await personalChief(ctx, { workspaceId: args.workspaceId, userId: viewer.userId }))?.agentId ?? null
    } catch {
      return null
    }
  },
})

/**
 * The imported chat a synced thread continues, sent from the person's computer with that thread. It is only the thread's
 * start: it isn't listed in Imported, and goes when the thread's copy does.
 */
export const attach = mutation({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies'), chat: piece },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const copy = await ctx.db.get(args.copyId)
    if (!copy || copy.workspaceId !== args.workspaceId || copy.userId !== viewer.userId) throw new ConvexError('THREAD_NOT_FOUND')
    checkSize([args.chat])
    const { from, messages: said, ...chat } = args.chat
    let saved = copy.continuesImportId ? await ctx.db.get(copy.continuesImportId) : null
    if (!saved) {
      const chatId: Id<'importedChats'> = await ctx.db.insert('importedChats', {
        ...chat, workspaceId: args.workspaceId, userId: viewer.userId, importedAt: Date.now(), messageCount: 0, sizeBytes: 0, state: 'thread',
      })
      await ctx.db.patch(copy._id, { continuesImportId: chatId })
      saved = (await ctx.db.get(chatId))!
    }
    // A chat listed in Imported is already whole and counted in the person's storage, so a thread never changes it.
    if (saved.state !== 'thread') return { messageCount: Math.max(saved.messageCount, from + said.length) }
    if (from > saved.messageCount) throw new ConvexError('INVALID_CHAT')
    const sizeBytes = saved.sizeBytes + await writeMessages(ctx, saved, from, said)
    const messageCount = Math.max(saved.messageCount, from + said.length)
    await ctx.db.patch(saved._id, { sizeBytes, messageCount })
    return { messageCount }
  },
})

async function request(ctx: Pick<QueryCtx, 'db'>, owner: ImportOwner, name: 'chatgpt' | 'claude' | 'gemini') {
  return await ctx.db.query('chatExportRequests')
    .withIndex('by_owner_source', q => q.eq('workspaceId', owner.workspaceId).eq('userId', owner.userId).eq('source', name)).unique()
}

async function finishRequest(ctx: MutationCtx, owner: ImportOwner, name: string) {
  if (name !== 'chatgpt' && name !== 'claude' && name !== 'gemini') return
  const row = await request(ctx, owner, name)
  if (row && row.doneAt === undefined) await ctx.db.patch(row._id, { doneAt: Date.now() })
}

/** The person opened an app's export page. Settings and the checklist show it as requested, and one email reminds them. */
export const requestExport = mutation({
  args: { workspaceId: v.string(), source: exportSource },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const owner = { workspaceId: args.workspaceId, userId: viewer.userId }
    const now = Date.now(), remindAt = now + REMIND_AFTER_MS[args.source]
    const existing = await request(ctx, owner, args.source)
    if (existing) await ctx.db.patch(existing._id, { requestedAt: now, remindAt, doneAt: undefined })
    else await ctx.db.insert('chatExportRequests', { ...owner, source: args.source, requestedAt: now, remindAt })
    await ctx.scheduler.runAt(remindAt, internal.chat.importedChats.remind, { userId: viewer.userId })
    return null
  },
})

/** Stops waiting for exports: no reminder, and the checklist item is done. */
export const dismissExports = mutation({
  args: { workspaceId: v.string(), source: v.optional(exportSource) },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const owner = { workspaceId: args.workspaceId, userId: viewer.userId }
    for (const name of args.source ? [args.source] : ['chatgpt', 'claude', 'gemini'] as const) await finishRequest(ctx, owner, name)
    return null
  },
})

/** Sends the one reminder, when the slowest app the person is waiting for has had time to finish. */
export const remind = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now()
    const requests = await ctx.db.query('chatExportRequests').withIndex('by_userId', q => q.eq('userId', args.userId)).collect()
    const waiting = requests.filter(row => row.doneAt === undefined)
    // Only ever one, however often they ask. A request due later sends it for all of them.
    if (waiting.length === 0 || requests.some(row => row.remindedAt !== undefined) || waiting.some(row => row.remindAt > now)) return
    for (const row of waiting) await ctx.db.patch(row._id, { remindedAt: now })
    const eventId = `chat-export-reminder:${args.userId}`
    const existing = await ctx.db.query('emailOutbox').withIndex('by_dedupeKey', q => q.eq('dedupeKey', eventId)).first()
    if (existing) return
    await ctx.db.insert('emailOutbox', {
      eventId, dedupeKey: eventId, topic: 'email.lifecycle.v1', status: 'pending', attempts: 0, maxAttempts: 8,
      availableAt: now, createdAt: now, updatedAt: now,
      payloadJson: JSON.stringify({
        name: 'chats.export_reminder', userId: args.userId, idempotencyKey: eventId,
        attributes: {
          sources: waiting.map(row => row.source).join(','), requestedAt: Math.min(...waiting.map(row => row.requestedAt)),
          workspaceId: waiting[0]!.workspaceId,
        },
      }),
    })
  },
})

const LEARN_CHATS = 60, LEARN_MESSAGES = 40, LEARN_MESSAGE_CHARACTERS = 1_500
/** Letters read before stopping, whatever is kept: one query can only read so much. */
const LEARN_READ_CHARACTERS = 4_000_000

/**
 * What the person themselves wrote in their newest chats from export files, for suggesting memories when they ask
 * (`POST /api/v1/memory/suggestions`). Chats that only stay on a computer are never here.
 */
export const ownWordsByServer = query({
  args: { serverSecret: v.string(), workspaceId: v.string(), userId: v.string(), maxCharacters: v.number() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const chats = await ctx.db.query('importedChats').withIndex('by_owner_state_updatedAt', q =>
      q.eq('workspaceId', args.workspaceId).eq('userId', args.userId).eq('state', 'ready')).order('desc').take(LEARN_CHATS)
    const kept: Array<{ title: string; updatedAt: number; messages: string[] }> = []
    let read = 0, characters = 0
    for (const chat of chats) {
      if (read >= LEARN_READ_CHARACTERS || characters >= args.maxCharacters) break
      const messages: string[] = []
      for await (const row of ctx.db.query('importedChatMessages').withIndex('by_chatId_position', q => q.eq('chatId', chat._id).lt('position', LEARN_MESSAGES))) {
        read += row.text.length
        const text = row.role === 'user' ? row.text.trim().slice(0, LEARN_MESSAGE_CHARACTERS) : ''
        if (text) { messages.push(text); characters += text.length }
        if (read >= LEARN_READ_CHARACTERS || characters >= args.maxCharacters) break
      }
      if (messages.length) kept.push({ title: chat.title, updatedAt: chat.updatedAt, messages })
    }
    const chief = await personalChief(ctx, args)
    return { chats: kept, modelId: chief?.modelId ?? null }
  },
})
