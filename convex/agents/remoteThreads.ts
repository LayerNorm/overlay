import { ConvexError, v, type Infer } from 'convex/values'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { currentEnvironment, isRemoved } from '../lib/connectedComputers'
import { remoteThreadInput } from '../lib/remoteThreads'
import { requireCopy } from './localThreadCopies'
import { COMPUTER_PAGE_WINDOW_MS, computerPageOpen } from '../../src/shared/agents/your-computers'
import { REMOTE_COMMAND_WAIT_MS, REMOTE_MESSAGE_MAX_CHARACTERS, REMOTE_REPLY_MAX_BYTES } from '../../src/shared/agents/remote-thread'

/**
 * Continuing a synced thread on its computer from a browser (internal/develop/private-threads.md, "From a browser").
 * The browser leaves a command and the desktop app's page on that computer runs it, at most once. Both sides are the
 * same signed-in person: only they can send to their computer, and only while it is connected and on for agents.
 */

const RETENTION_MS = 24 * 60 * 60_000
type Command = Doc<'localThreadCommands'>

/** The copy's computer, when its owner can send to it. */
async function requireOpenComputer(ctx: QueryCtx, copy: Doc<'localThreadCopies'>, now: number) {
  const environment = copy.environmentId ? await currentEnvironment(ctx, copy.environmentId) : null
  if (!environment || environment.kind !== 'local' || environment.workspaceId !== copy.workspaceId
    || environment.approvedByUserId !== copy.userId || isRemoved(environment) || environment.status === 'pending') throw new ConvexError('COMPUTER_NOT_FOUND')
  if (environment.pausedAt !== undefined) throw new ConvexError('COMPUTER_OFF')
  if (!computerPageOpen(environment, now)) throw new ConvexError('COMPUTER_OFFLINE')
  return environment
}

async function replyOf(ctx: QueryCtx, command: Command) {
  const reply = await ctx.db.query('localThreadReplies').withIndex('by_copyId', q => q.eq('copyId', command.copyId)).unique()
  return reply?.commandId === command.commandId ? reply : null
}

/** The turn in progress: claimed, or still waiting to be picked up. */
async function activeTurn(ctx: QueryCtx, copyId: Doc<'localThreadCopies'>['_id'], now: number) {
  const recent = await ctx.db.query('localThreadCommands').withIndex('by_copyId_createdAt', q => q.eq('copyId', copyId)).order('desc').take(20)
  for (const row of recent) {
    if (row.input?.kind === 'stop') continue
    if (row.status === 'pending' && row.deadlineAt > now) return row
    // One whose computer went away mid-turn no longer holds the thread.
    if (row.status === 'claimed' && Math.max(row.updatedAt, (await replyOf(ctx, row))?.updatedAt ?? 0) > now - COMPUTER_PAGE_WINDOW_MS) return row
  }
  return null
}

/** What the browser shows: the computer, and the last turn it sent with the reply so far. */
export const state = query({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies') },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId).catch(() => ({ copy: null }))
    if (!copy) return null
    const environment = copy.environmentId ? await currentEnvironment(ctx, copy.environmentId) : null
    const removed = !environment || isRemoved(environment) || environment.workspaceId !== copy.workspaceId
      || environment.approvedByUserId !== copy.userId
    const recent = await ctx.db.query('localThreadCommands').withIndex('by_copyId_createdAt', q => q.eq('copyId', copy._id)).order('desc').take(20)
    // Only the newest turn counts: one that went well also settles an older failure.
    const latest = recent.find(row => row.input?.kind !== 'stop')
    const command = latest && latest.status !== 'done' ? latest : null
    const reply = command ? await replyOf(ctx, command) : null
    return {
      computer: { known: copy.environmentId !== undefined, removed, off: environment?.pausedAt !== undefined, remoteSeenAt: environment?.remoteSeenAt ?? null },
      command: command ? {
        id: command.commandId, status: command.status, input: command.input ?? null, error: command.error ?? null,
        createdAt: command.createdAt, deadlineAt: command.deadlineAt, seenAt: Math.max(command.updatedAt, reply?.updatedAt ?? 0),
        bodies: reply?.bodies ?? [],
      } : null,
    }
  },
})

export const send = mutation({
  args: { workspaceId: v.string(), copyId: v.id('localThreadCopies'), commandId: v.string(), input: remoteThreadInput },
  handler: async (ctx, args) => {
    const { copy } = await requireCopy(ctx, args.workspaceId, args.copyId)
    if (copy.movedTo) throw new ConvexError('THREAD_NOT_FOUND')
    checkInput(args.input)
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(args.commandId)) throw new ConvexError('INVALID_COMMAND')
    const now = Date.now()
    const environment = await requireOpenComputer(ctx, copy, now)
    const existing = await ctx.db.query('localThreadCommands').withIndex('by_commandId', q => q.eq('commandId', args.commandId)).unique()
    if (existing) {
      if (existing.copyId !== copy._id) throw new ConvexError('INVALID_COMMAND')
      return null
    }
    const active = await activeTurn(ctx, copy._id, now)
    if (args.input.kind !== 'stop' && active) throw new ConvexError('THREAD_BUSY')
    if (args.input.kind === 'stop' && active?.status === 'pending') {
      // Nobody picked it up yet, so it never runs.
      await ctx.db.patch(active._id, { status: 'failed', error: 'STOPPED', updatedAt: now })
      return null
    }
    await ctx.db.insert('localThreadCommands', {
      commandId: args.commandId, copyId: copy._id, workspaceId: copy.workspaceId, userId: copy.userId,
      environmentId: environment.environmentId, input: args.input, status: 'pending',
      createdAt: now, updatedAt: now, deadlineAt: now + REMOTE_COMMAND_WAIT_MS,
    })
    return null
  },
})

function checkInput(input: Infer<typeof remoteThreadInput>) {
  if (input.kind === 'message') {
    if (!input.id || input.id.length > 200 || !input.text.trim()) throw new ConvexError('INVALID_COMMAND')
    if (input.text.length > REMOTE_MESSAGE_MAX_CHARACTERS) throw new ConvexError('MESSAGE_TOO_LONG')
  }
  if (input.kind === 'answers') {
    const { approvals, answers } = input
    if (approvals.length + answers.length === 0 || approvals.length > 200 || answers.length > 200
      || approvals.some(({ id }) => !id || id.length > 200)
      || answers.some(({ toolCallId, answer }) => !toolCallId || toolCallId.length > 500 || answer.length > 32_000)) throw new ConvexError('INVALID_COMMAND')
  }
}

/** For the desktop app's page: what waits for this computer, and turns it had started. */
export const waiting = query({
  args: { workspaceId: v.string(), environmentId: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const commands: Command[] = []
    for (const status of ['pending', 'claimed'] as const) {
      commands.push(...await ctx.db.query('localThreadCommands')
        .withIndex('by_userId_workspaceId_status', q => q.eq('userId', viewer.userId).eq('workspaceId', args.workspaceId).eq('status', status))
        .order('desc').take(50))
    }
    const found = await Promise.all(commands.map(async command => {
      const environment = await currentEnvironment(ctx, command.environmentId)
      const copy = await ctx.db.get(command.copyId)
      return environment?.environmentId === args.environmentId && copy?.userId === viewer.userId && command.input ? {
        id: command.commandId, status: command.status as 'pending' | 'claimed', input: command.input,
        copyId: copy._id, agentId: copy.agentId, localThreadId: copy.localThreadId,
      } : null
    }))
    return found.filter(command => command !== null)
  },
})

async function requireCommand(ctx: MutationCtx, workspaceId: string, commandId: string) {
  const viewer = await requireNativeWorkspace(ctx, workspaceId)
  const command = await ctx.db.query('localThreadCommands').withIndex('by_commandId', q => q.eq('commandId', commandId)).unique()
  if (!command || command.userId !== viewer.userId || command.workspaceId !== workspaceId) throw new ConvexError('COMMAND_NOT_FOUND')
  return command
}

/** Takes a command, once. False when it waited too long, or its computer was removed or turned off since. */
export const claim = mutation({
  args: { workspaceId: v.string(), commandId: v.string() },
  handler: async (ctx, args) => {
    const command = await requireCommand(ctx, args.workspaceId, args.commandId)
    if (command.status !== 'pending') return false
    const now = Date.now()
    const copy = await ctx.db.get(command.copyId)
    const refused = !copy ? 'THREAD_NOT_FOUND' : command.deadlineAt < now ? 'COMPUTER_OFFLINE'
      : await requireOpenComputer(ctx, copy, now).then(() => null, (error: unknown) => {
        if (error instanceof ConvexError) return String(error.data)
        throw error
      })
    await ctx.db.patch(command._id, refused ? { status: 'failed', error: refused, updatedAt: now } : { status: 'claimed', updatedAt: now })
    return refused === null
  },
})

/** The reply so far. Sent without messages, it only says the turn is still going. */
export const progress = mutation({
  args: { workspaceId: v.string(), commandId: v.string(), bodies: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const command = await requireCommand(ctx, args.workspaceId, args.commandId)
    if (command.status !== 'claimed') return null
    const now = Date.now()
    if (!args.bodies) {
      await ctx.db.patch(command._id, { updatedAt: now })
      return null
    }
    const size = args.bodies.reduce((total, body) => total + new TextEncoder().encode(body).byteLength, 0)
    if (size > REMOTE_REPLY_MAX_BYTES) throw new ConvexError('REPLY_TOO_LARGE')
    const reply = await ctx.db.query('localThreadReplies').withIndex('by_copyId', q => q.eq('copyId', command.copyId)).unique()
    const next = { commandId: command.commandId, bodies: args.bodies, updatedAt: now }
    if (reply) await ctx.db.patch(reply._id, next)
    else await ctx.db.insert('localThreadReplies', { copyId: command.copyId, ...next })
    return null
  },
})

/** The turn ended, and its messages are in the copy. A message that never ran keeps its words, to be sent again. */
export const finish = mutation({
  args: { workspaceId: v.string(), commandId: v.string(), error: v.optional(v.string()), unsent: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const command = await requireCommand(ctx, args.workspaceId, args.commandId)
    if (command.status !== 'claimed') return null
    const reply = await replyOf(ctx, command)
    if (reply) await ctx.db.delete(reply._id)
    await ctx.db.patch(command._id, {
      status: args.error ? 'failed' : 'done', updatedAt: Date.now(), ...(args.error ? { error: args.error.slice(0, 1_000) } : {}),
      // A stop stays recognizable, so it is never taken for the thread's last turn.
      ...(args.unsent || command.input?.kind === 'stop' ? {} : { input: undefined }),
    })
    return null
  },
})

/** Records which computer has these synced threads: the app may have connected after they were synced, or again. */
export const setComputer = mutation({
  args: { workspaceId: v.string(), environmentId: v.string(), localThreadIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const environment = await currentEnvironment(ctx, args.environmentId)
    if (!environment || environment.workspaceId !== args.workspaceId || environment.approvedByUserId !== viewer.userId
      || environment.kind !== 'local' || isRemoved(environment)) throw new ConvexError('COMPUTER_NOT_FOUND')
    if (args.localThreadIds.length > 100) throw new ConvexError('TOO_MANY_THREADS')
    for (const localThreadId of args.localThreadIds) {
      const copy = await ctx.db.query('localThreadCopies')
        .withIndex('by_userId_localThreadId', q => q.eq('userId', viewer.userId).eq('localThreadId', localThreadId)).unique()
      if (copy?.workspaceId === args.workspaceId && !copy.movedTo && copy.environmentId !== environment.environmentId) {
        await ctx.db.patch(copy._id, { environmentId: environment.environmentId })
      }
    }
    return null
  },
})

export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - RETENTION_MS
    const old = await ctx.db.query('localThreadCommands').withIndex('by_createdAt', q => q.lt('createdAt', cutoff)).take(500)
    for (const command of old) {
      // A turn can run for a long time; it goes once it stops reporting.
      if (command.status === 'claimed' && command.updatedAt >= cutoff) continue
      const reply = await replyOf(ctx, command)
      if (reply) await ctx.db.delete(reply._id)
      await ctx.db.delete(command._id)
    }
    return old.length
  },
})
