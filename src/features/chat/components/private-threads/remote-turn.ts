import { isToolUIPart, readUIMessageStream, type UIMessage } from 'ai'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { localThreadCopyBody } from '@/shared/agents/local-thread-copy'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { fitReplyBodies } from '@/shared/agents/remote-thread'
import type { PrivateTurnSettings } from './desktop-chat-transport'
import { PrivateTurnStream } from './private-turn-stream'
import type { LocalThread } from './private-thread-types'
import { withAnswers, type RemoteAnswers } from './remote-answers'

/**
 * Runs what a browser sent to a thread on this computer (internal/develop/private-threads.md, "From a browser"). It is
 * the same turn as one typed here; its reply also goes to the browser while it runs, and to the synced copy at the end.
 */
export type RemoteCommand = {
  id: string
  status: 'pending' | 'claimed'
  /** Only the dedicated MCP queue may start a fresh thread. */
  create?: boolean
  localThreadId: string
  agentId: string
  input: { kind: 'message'; id: string; text: string } | ({ kind: 'answers' } & RemoteAnswers) | { kind: 'stop' }
}

export type RemoteTurnDeps = {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  /** Takes the command, once. False when it is too late, or this computer may not run it any more. */
  claim(id: string): Promise<boolean>
  /** The reply so far, or only that the turn is still going. */
  progress(id: string, bodies?: string[]): Promise<unknown>
  finish(id: string, result: { error?: string; unsent?: boolean }): Promise<unknown>
  upload(thread: LocalThread): Promise<unknown>
  mcp?: { reply(id: string, text: string): Promise<unknown> }
}

const HEARTBEAT_MS = 30_000
const PUBLISH_MS = 1_000
/** A long reply is sent less often: every second per this many bytes. */
const PUBLISH_BYTES = 100_000
const TRIES = 3

/** Threads with a turn from a browser, and whether it was stopped before it began. */
const active = new Map<string, { stopped: boolean }>()

async function retry(work: () => Promise<unknown>, wait = 1_000): Promise<boolean> {
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    try {
      await work()
      return true
    } catch {
      if (attempt < TRIES) await new Promise((resolve) => setTimeout(resolve, wait * attempt))
    }
  }
  return false
}

/** Sends the latest messages at most every so often. It goes by arriving parts, because a hidden page's timers are slow. */
function publisher(send: (bodies: string[]) => Promise<unknown>) {
  let latest: UIMessage[] | null = null
  let sending = false
  let closed = false
  let nextAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (closed || sending || !latest) return
    const wait = nextAt - Date.now()
    clearTimeout(timer)
    if (wait > 0) {
      timer = setTimeout(flush, wait)
      return
    }
    const bodies = fitReplyBodies(latest.map((message) => localThreadCopyBody(message as never)))
    latest = null
    sending = true
    nextAt = Date.now() + Math.max(PUBLISH_MS, bodies.join('').length / PUBLISH_BYTES * PUBLISH_MS)
    void send(bodies).catch(() => undefined).then(() => {
      sending = false
      flush()
    })
  }
  return {
    show: (messages: UIMessage[]) => { latest = [...messages]; flush() },
    close: () => { closed = true; clearTimeout(timer) },
  }
}

/** Waits for a turn of this thread to end; the error it ended with, if any. */
function turnEnd(bridge: DesktopBridge, threadId: string, turnId?: string) {
  let off = () => {}
  const ended = new Promise<{ error?: string; stopped: boolean }>((resolve) => {
    off = bridge.on('localThreads.turn', (event) => {
      if (event.threadId !== threadId || event.state === 'running' || (turnId && event.turnId !== turnId)) return
      off()
      resolve({
        stopped: event.state === 'stopped',
        error: event.state === 'error' ? event.error?.trim() || 'The agent stopped without reporting a reason.' : undefined,
      })
    })
  })
  return { ended, cancel: () => off() }
}

async function complete(deps: RemoteTurnDeps, command: RemoteCommand, thread: LocalThread, error: string | undefined) {
  // The turn may have named the thread.
  const latest = await deps.bridge.call('localThreads.get', { owner: deps.owner, threadId: thread.id, page: {} }).then((page) => page.thread, () => thread)
  const synced = await retry(() => deps.upload(latest))
  const problem = error ?? (synced ? undefined : 'REPLY_NOT_SYNCED')
  await retry(() => deps.finish(command.id, problem ? { error: problem } : {}))
}

function assignmentText(replies: UIMessage[]) {
  const parts = replies.filter(Boolean).flatMap(message => message.parts)
  const awaitingUser = parts.some(part => isToolUIPart(part) && (part.state === 'approval-requested' ||
    (part.type === 'tool-harness_report_blocker' && part.state === 'input-available')))
  if (awaitingUser) return null
  return parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n').trim()
}

async function openCommandThread(command: RemoteCommand, { bridge, owner, mcp }: RemoteTurnDeps) {
  const { localThreadId: threadId, agentId, input } = command
  if (mcp && input.kind !== 'message') return 'THREAD_CHANGED'
  if (mcp && command.create) await bridge.call('localThreads.create', { owner, threadId, agentId, folder: null })
  const page = await bridge.call('localThreads.get', { owner, threadId, page: {} }).catch(() => null)
  if (!page) return 'THREAD_NOT_FOUND'
  if (mcp && (page.thread.agentId !== agentId || page.thread.folder)) return 'THREAD_CHANGED'
  if (page.running) return 'THREAD_BUSY'
  return page
}

async function finishCommand(command: RemoteCommand, deps: RemoteTurnDeps, thread: LocalThread,
  replies: UIMessage[], { error, stopped }: { error?: string; stopped: boolean }) {
  if (!deps.mcp) return complete(deps, command, thread, error)
  const { reply } = deps.mcp
  const text = assignmentText(replies)
  if (!error && !stopped && text) {
    await retry(() => reply(command.id, text))
    return
  }
  const reason = stopped ? 'STOPPED' : error ? 'TURN_FAILED' : 'CHECK_DESKTOP'
  await retry(() => deps.finish(command.id, { error: reason }))
}

/** `settings` is a sentence or code when this computer can't run the thread's agent. */
export async function runRemoteTurn(command: RemoteCommand, settings: PrivateTurnSettings | string, deps: RemoteTurnDeps): Promise<void> {
  const { bridge, owner } = deps
  const { input, localThreadId: threadId } = command
  if (input.kind === 'stop' || !await deps.claim(command.id)) return
  const refuse = (error: string) => retry(() => deps.finish(command.id, { error, unsent: true }))
  if (typeof settings === 'string') return void await refuse(settings)
  if (deps.mcp && settings.model.provider === 'overlay' && !isByokModelId(settings.model.modelId)) {
    return void await refuse('MODEL_UNAVAILABLE')
  }
  if (active.has(threadId)) return void await refuse('THREAD_BUSY')
  const state = { stopped: false }
  active.set(threadId, state)
  const heartbeat = setInterval(() => void deps.progress(command.id).catch(() => undefined), HEARTBEAT_MS)
  const publish = deps.mcp ? null : publisher((bodies) => deps.progress(command.id, bodies))
  const turnId = `turn_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const end = turnEnd(bridge, threadId, turnId)
  let turn: PrivateTurnStream | null = null
  try {
    const page = await openCommandThread(command, deps)
    if (typeof page === 'string') return void await refuse(page)
    turn = new PrivateTurnStream(bridge, threadId, turnId)
    let stream = turn.next()
    try {
      await bridge.call('localThreads.send', {
        owner, threadId, turnId, ...settings,
        ...(deps.mcp ? { approvalMode: 'ask' as const } : {}),
        input: input.kind === 'message' ? { message: { id: input.id, text: input.text } }
          : { approvals: input.approvals, ...(input.answers.length ? { answers: input.answers } : {}) },
      })
    } catch (error) {
      return void await refuse(error instanceof Error && error.message ? error.message : 'The message wasn’t sent.')
    }
    if (state.stopped) void bridge.call('localThreads.stop', { owner, threadId }).catch(() => undefined)
    const last = page.messages.at(-1) as unknown as UIMessage | undefined
    // Answers continue the reply that asked; a message starts a new one.
    let continued = input.kind === 'answers' && last?.role === 'assistant' ? withAnswers(last, input) : undefined
    const replies: UIMessage[] = []
    for (let index = 0; stream; index++) {
      for await (const message of readUIMessageStream({ stream, ...(continued ? { message: continued } : {}), onError: () => undefined })) {
        replies[index] = message
        publish?.show(replies.filter(Boolean))
      }
      continued = undefined
      stream = turn.next()
    }
    const { error, stopped } = await end.ended
    publish?.close()
    await finishCommand(command, deps, page.thread, replies, { error, stopped })
  } catch (error) {
    if (!deps.mcp) throw error
    await refuse('CHECK_DESKTOP')
  } finally {
    publish?.close()
    end.cancel()
    turn?.close()
    clearInterval(heartbeat)
    active.delete(threadId)
  }
}

/** This page was reloaded while a browser's turn ran here. The desktop app kept running it; this reports how it ends. */
export async function resumeRemoteTurn(command: RemoteCommand, deps: RemoteTurnDeps): Promise<void> {
  const { bridge, owner } = deps
  const { localThreadId: threadId } = command
  if (active.has(threadId)) return
  active.set(threadId, { stopped: false })
  const heartbeat = setInterval(() => void deps.progress(command.id).catch(() => undefined), HEARTBEAT_MS)
  const end = turnEnd(bridge, threadId)
  try {
    const page = await bridge.call('localThreads.get', { owner, threadId, page: {} }).catch(() => null)
    if (!page) return void await retry(() => deps.finish(command.id, { error: 'THREAD_NOT_FOUND' }))
    void deps.progress(command.id).catch(() => undefined)
    await complete(deps, command, page.thread, page.running ? (await end.ended).error : undefined)
  } finally {
    end.cancel()
    clearInterval(heartbeat)
    active.delete(threadId)
  }
}

export async function stopRemoteTurn(command: RemoteCommand, deps: RemoteTurnDeps): Promise<void> {
  if (!await deps.claim(command.id)) return
  const { owner, bridge } = deps
  const running = active.get(command.localThreadId)
  if (running) running.stopped = true
  const stopped = await bridge.call('localThreads.stop', { owner, threadId: command.localThreadId }).then(() => true, () => false)
  await retry(() => deps.finish(command.id, stopped ? {} : { error: 'Couldn’t stop it.' }))
}
