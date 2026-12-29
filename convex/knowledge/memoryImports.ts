import { ConvexError, v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { workspacePlanTierFor } from '../billing/planTier'
import { requireServerSecret } from '../lib/auth'
import { mayUseNativeModel, requireNativeCapability } from '../lib/nativeCapabilities'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { findSameMemory } from '../lib/sameMemory'
import { FREE_PLAN_MEMORY_LIMIT } from '../../src/shared/billing/billing-pricing'
import { cutText, MEMORY_IMPORT_PART_CHARS, MEMORY_IMPORT_PIECE_CHARS, memoryContentKey } from '../../src/shared/knowledge/memory-import'

/**
 * Text of any length becomes memories in the background (internal/develop/memories.md). The text is cut into pieces;
 * `memoryImportsNode:run` reads a few at a time and `save` stores what it found and deletes the piece in one step, so a
 * run that dies repeats only what wasn't saved. There is no limit on the length: a person's imports read at most
 * `PIECES_PER_HOUR` an hour, and the rest waits its turn.
 */

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** About a million characters an hour for one person. */
const PIECES_PER_HOUR = 250
const PIECES_AT_ONCE = 4
/** What one person can have waiting, about 20 million characters. Only a script reaches this. */
const MAX_WAITING_PIECES = 5_000
const MAX_UNFINISHED = 500
const LEASE_MS = 4 * MINUTE
const TOPIC = v.union(v.literal('fact'), v.literal('preference'), v.literal('project'), v.literal('decision'))
const SOURCE = v.union(v.literal('chatgpt'), v.literal('claude'), v.literal('gemini'), v.literal('file'))
const ADD_ARGS = {
  workspaceId: v.string(),
  /** Names this import, so a repeated call adds nothing twice. */
  requestId: v.string(),
  text: v.string(),
  from: v.optional(SOURCE),
  /** Long text arrives in several parts, in order. */
  part: v.optional(v.number()), last: v.optional(v.boolean()),
}
type AddArgs = { workspaceId: string; requestId: string; text: string; from?: 'chatgpt' | 'claude' | 'gemini' | 'file'; part?: number; last?: boolean }

const start = (ctx: MutationCtx, importId: Id<'memoryImports'>, delay = 0) =>
  ctx.scheduler.runAfter(delay, internal.knowledge.memoryImportsNode.run, { importId })

/** Pieces this person still has to be read, in every workspace. Too many unfinished imports to count is over the limit. */
async function waitingPieces(ctx: MutationCtx, userId: string): Promise<number> {
  let waiting = 0
  for (const state of ['receiving', 'working', 'waiting', 'full'] as const) {
    const rows = await ctx.db.query('memoryImports').withIndex('by_userId_state', q => q.eq('userId', userId).eq('state', state)).take(MAX_UNFINISHED)
    if (rows.length === MAX_UNFINISHED) return Infinity
    for (const row of rows) waiting += row.pieces - row.piecesDone
  }
  return waiting
}

async function addText(ctx: MutationCtx, userId: string, { workspaceId, requestId, text, from, part = 0, last = true }: AddArgs) {
  if (!requestId || requestId.length > 200 || text.length > MEMORY_IMPORT_PART_CHARS * 1.1) throw new ConvexError('INVALID_IMPORT')
  const found = await ctx.db.query('memoryImports')
    .withIndex('by_userId_requestId', q => q.eq('userId', userId).eq('requestId', requestId)).unique()
  if (found && found.workspaceId !== workspaceId) throw new ConvexError('INVALID_IMPORT')
  if (found && (found.state !== 'receiving' || part < found.parts)) return found._id
  if (part !== (found?.parts ?? 0)) throw new ConvexError('INVALID_IMPORT')
  const pieces = cutText(text, MEMORY_IMPORT_PIECE_CHARS)
  if (!found && last && !pieces.length) throw new ConvexError('NOTHING_TO_ADD')

  if (await waitingPieces(ctx, userId) + pieces.length > MAX_WAITING_PIECES) throw new ConvexError('TOO_MUCH_WAITING')

  const now = Date.now()
  const importId = found?._id ?? await ctx.db.insert('memoryImports', {
    workspaceId, userId, requestId, from, state: 'receiving', parts: 0, pieces: 0, piecesDone: 0, added: 0, skipped: 0, createdAt: now, updatedAt: now,
  })
  const before = found?.pieces ?? 0
  for (const [index, piece] of pieces.entries()) {
    await ctx.db.insert('memoryImportPieces', { importId, position: before + index, text: piece, attempts: 0 })
  }
  await ctx.db.patch(importId, { parts: part + 1, pieces: before + pieces.length, updatedAt: now, ...(last ? { state: 'working' as const } : {}) })
  if (last) await start(ctx, importId)
  return importId
}

/** Adds text of any length to the person's own memories. */
export const add = mutation({
  args: ADD_ARGS,
  returns: v.id('memoryImports'),
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    await requireNativeCapability(ctx, viewer.userId, 'memory.use')
    return await addText(ctx, viewer.userId, args)
  },
})

/** The same for Overlay's server, which has already checked the person (POST /api/v1/memory). */
export const addByServer = mutation({
  args: { ...ADD_ARGS, serverSecret: v.string(), userId: v.string() },
  returns: v.id('memoryImports'),
  handler: async (ctx, { serverSecret, userId, ...args }) => {
    requireServerSecret(serverSecret)
    return await addText(ctx, userId, args)
  },
})

async function ownImport(ctx: MutationCtx, importId: Id<'memoryImports'>) {
  const row = await ctx.db.get(importId)
  if (!row) throw new ConvexError('NOT_FOUND')
  const viewer = await requireNativeWorkspace(ctx, row.workspaceId)
  if (row.userId !== viewer.userId) throw new ConvexError('NOT_FOUND')
  return row
}

/** The person's imports that are running, or that finished in the last day and weren't dismissed. Null without access. */
export const recent = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, { workspaceId }) => {
    let viewer
    try { viewer = await requireNativeWorkspace(ctx, workspaceId) } catch { return null }
    const rows = await ctx.db.query('memoryImports')
      .withIndex('by_owner', q => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId)).order('desc').take(10)
    return rows.filter(row => row.dismissedAt === undefined && row.state !== 'undone').map(row => ({
      importId: row._id, requestId: row.requestId, state: row.state, pieces: row.pieces, piecesDone: row.piecesDone,
      added: row.added, skipped: row.skipped, resumeAt: row.resumeAt ?? null, updatedAt: row.updatedAt,
    }))
  },
})

/** Hides a finished import. One stopped at the Free limit also gives up the text it had left. */
export const dismiss = mutation({
  args: { importId: v.id('memoryImports') },
  handler: async (ctx, { importId }) => {
    const row = await ownImport(ctx, importId)
    if (row.state !== 'done' && row.state !== 'full') return
    await ctx.db.patch(importId, { state: 'done', dismissedAt: Date.now() })
    if (row.state === 'full') await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropPieces, { importId })
  },
})

/** Stops an import and deletes every memory it added. */
export const undo = mutation({
  args: { importId: v.id('memoryImports') },
  handler: async (ctx, { importId }) => {
    await ownImport(ctx, importId)
    await ctx.db.patch(importId, { state: 'undone', updatedAt: Date.now() })
    await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropPieces, { importId })
    await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropMemories, { importId })
  },
})

export const dropPieces = internalMutation({
  args: { importId: v.id('memoryImports') },
  handler: async (ctx, { importId }) => {
    const rows = await ctx.db.query('memoryImportPieces').withIndex('by_importId_position', q => q.eq('importId', importId)).take(200)
    for (const row of rows) await ctx.db.delete(row._id)
    if (rows.length === 200) await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropPieces, { importId })
  },
})

export const dropMemories = internalMutation({
  args: { importId: v.id('memoryImports') },
  handler: async (ctx, { importId }) => {
    const rows = await ctx.db.query('memories').withIndex('by_importId', q => q.eq('importId', importId))
      .filter(q => q.eq(q.field('deletedAt'), undefined)).take(40)
    const now = Date.now()
    for (const row of rows) {
      await ctx.runMutation(internal.knowledge.knowledge.purgeKnowledgeSource, { sourceKind: 'memory', sourceId: row._id, userId: row.userId })
      await ctx.db.patch(row._id, { deletedAt: now, updatedAt: now })
    }
    if (rows.length === 40) await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropMemories, { importId })
  },
})

/** How many of `wanted` pieces this person may still read this hour, counting them; else when the hour is over. */
async function takeFromHour(ctx: MutationCtx, userId: string, wanted: number): Promise<{ allowed: number; resumeAt: number }> {
  const bucketKey = `memory-import:${userId}`, now = Date.now()
  const row = await ctx.db.query('rateLimitWindows').withIndex('by_bucketKey', q => q.eq('bucketKey', bucketKey)).first()
  const open = row && row.resetAt > now ? row : null
  const allowed = Math.min(wanted, PIECES_PER_HOUR - (open?.count ?? 0))
  const next = { bucket: 'memory-import', bucketKey, count: (open?.count ?? 0) + Math.max(0, allowed), resetAt: open?.resetAt ?? now + HOUR, updatedAt: now }
  if (row) await ctx.db.patch(row._id, next)
  else await ctx.db.insert('rateLimitWindows', next)
  return { allowed: Math.max(0, allowed), resumeAt: next.resetAt }
}

/** Gives a run its next pieces. None when the import is finished, paused, or another run has it. */
export const claim = internalMutation({
  args: { importId: v.id('memoryImports'), runner: v.string() },
  handler: async (ctx, { importId, runner }) => {
    const row = await ctx.db.get(importId)
    const now = Date.now()
    if (!row || row.state !== 'working' || (row.runner !== runner && (row.leaseUntil ?? 0) > now)) return null
    const next = await ctx.db.query('memoryImportPieces').withIndex('by_importId_position', q => q.eq('importId', importId)).take(PIECES_AT_ONCE)
    if (!next.length) {
      await ctx.db.patch(importId, { state: 'done', runner: undefined, leaseUntil: undefined, updatedAt: now })
      if (row.added > 0) {
        await ctx.scheduler.runAfter(0, internal.knowledge.memoryProfiles.compileInternal, {
          ownerId: row.userId, workspaceId: row.workspaceId, billingActorUserId: row.userId,
        })
      }
      return null
    }
    const { allowed, resumeAt } = await takeFromHour(ctx, row.userId, next.length)
    if (!allowed) {
      await ctx.db.patch(importId, { state: 'waiting', resumeAt, runner: undefined, leaseUntil: undefined, updatedAt: now })
      await ctx.scheduler.runAt(resumeAt, internal.knowledge.memoryImports.resume, { importId })
      return null
    }
    const pieces = next.slice(0, allowed)
    for (const piece of pieces) await ctx.db.patch(piece._id, { attempts: piece.attempts + 1 })
    await ctx.db.patch(importId, { runner, leaseUntil: now + LEASE_MS, resumeAt: undefined, updatedAt: now })
    return {
      userId: row.userId, workspaceId: row.workspaceId,
      pieces: pieces.map(piece => ({ pieceId: piece._id, text: piece.text, attempt: piece.attempts + 1 })),
    }
  },
})

/** Asked before every batch, so a permission taken away stops the model for the rest. */
export const mayUseModel = internalQuery({
  args: { userId: v.string(), modelId: v.string() },
  handler: async (ctx, { userId, modelId }) => await mayUseNativeModel(ctx, userId, modelId),
})

/** How many more memories a Free workspace holds; no limit on a paid plan. */
async function roomIn(ctx: Pick<MutationCtx, 'db'>, workspaceId: string): Promise<number> {
  if (await workspacePlanTierFor(ctx, workspaceId) !== 'free') return Infinity
  const live = await ctx.db.query('memories')
    .withIndex('by_workspaceId_live', q => q.eq('workspaceId', workspaceId).eq('deletedAt', undefined).eq('supersededAt', undefined))
    .take(FREE_PLAN_MEMORY_LIMIT)
  return FREE_PLAN_MEMORY_LIMIT - live.length
}

/** Saves what one piece held and deletes the piece, together. What the Free plan has no room for stays in the piece. */
export const save = internalMutation({
  args: {
    importId: v.id('memoryImports'), pieceId: v.id('memoryImportPieces'),
    facts: v.array(v.object({ content: v.string(), type: TOPIC, importance: v.number() })),
  },
  handler: async (ctx, { importId, pieceId, facts }) => {
    const [row, piece] = await Promise.all([ctx.db.get(importId), ctx.db.get(pieceId)])
    if (!row || !piece || (row.state !== 'working' && row.state !== 'full')) return
    const owner = { workspaceId: row.workspaceId, userId: row.userId }
    let room = await roomIn(ctx, row.workspaceId)
    let added = 0, skipped = 0
    const left: string[] = []
    const now = Date.now()
    for (const { content, type, importance } of facts) {
      if (await findSameMemory(ctx, owner, content)) { skipped++; continue }
      if (room <= 0) { left.push(content.replace(/\s*\n\s*/g, ' ')); continue }
      const memoryId = await ctx.db.insert('memories', {
        ...owner, content, contentKey: memoryContentKey(content), type, importance, source: 'manual', actor: 'user',
        visibility: 'owner', sourceCount: 1, importId, importedFrom: row.from, createdAt: now, updatedAt: now,
      })
      await ctx.scheduler.runAfter(0, internal.knowledge.knowledge.reindexMemoryInternal, { memoryId })
      room--
      added++
    }
    const totals = { added: row.added + added, skipped: row.skipped + skipped, updatedAt: now }
    if (left.length) {
      await ctx.db.patch(pieceId, { text: left.join('\n'), attempts: 0 })
      await ctx.db.patch(importId, { ...totals, state: 'full', runner: undefined, leaseUntil: undefined })
      return
    }
    await ctx.db.delete(pieceId)
    await ctx.db.patch(importId, { ...totals, piecesDone: row.piecesDone + 1 })
  },
})

async function goOn(ctx: MutationCtx, row: Doc<'memoryImports'>) {
  await ctx.db.patch(row._id, { state: 'working', resumeAt: undefined, runner: undefined, leaseUntil: undefined, updatedAt: Date.now() })
  await start(ctx, row._id)
}

/** A run near its time limit lets the next one continue. */
export const handOver = internalMutation({
  args: { importId: v.id('memoryImports'), runner: v.string() },
  handler: async (ctx, { importId, runner }) => {
    const row = await ctx.db.get(importId)
    if (row?.state === 'working' && row.runner === runner) await goOn(ctx, row)
  },
})

export const resume = internalMutation({
  args: { importId: v.id('memoryImports') },
  handler: async (ctx, { importId }) => {
    const row = await ctx.db.get(importId)
    if (row?.state === 'waiting' && (row.resumeAt ?? 0) <= Date.now()) await goOn(ctx, row)
  },
})

/**
 * Every five minutes: goes on with imports whose run died, whose hour is over, whose last part never came, or that a paid
 * plan or a deleted memory now has room for. Text waiting for room is kept 30 days.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now()
    const oldest = (state: Doc<'memoryImports'>['state'], before: number) => ctx.db.query('memoryImports')
      .withIndex('by_state_updatedAt', q => q.eq('state', state).lt('updatedAt', before)).take(50)
    for (const row of await oldest('working', now - LEASE_MS)) if ((row.leaseUntil ?? 0) < now) await goOn(ctx, row)
    for (const row of await oldest('waiting', now - MINUTE)) if ((row.resumeAt ?? 0) < now - MINUTE) await goOn(ctx, row)
    for (const row of await oldest('receiving', now - 10 * MINUTE)) await goOn(ctx, row)
    for (const row of await oldest('full', now)) {
      if (row.createdAt < now - 30 * DAY) {
        await ctx.db.patch(row._id, { state: 'done', dismissedAt: now, updatedAt: now })
        await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropPieces, { importId: row._id })
      } else if (await roomIn(ctx, row.workspaceId) > 0) await goOn(ctx, row)
      // Looked at: the next sweep starts with the ones it hasn't reached.
      else await ctx.db.patch(row._id, { updatedAt: now })
    }
  },
})

/** Fills `contentKey` on memories saved before it existed. Run once until `isDone`; without it they aren't found as repeats. */
export const backfillContentKeys = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('memories').paginate({ cursor: cursor ?? null, numItems: 200 })
    for (const row of page.page) if (row.contentKey === undefined) await ctx.db.patch(row._id, { contentKey: memoryContentKey(row.content) })
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.backfillContentKeys, { cursor: page.continueCursor })
    return { isDone: page.isDone, scanned: page.page.length }
  },
})
