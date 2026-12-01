import { randomUUID } from 'node:crypto'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { setImmediate, setTimeout as wait } from 'node:timers/promises'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import {
  convertToModelMessages,
  createUIMessageStream,
  streamText,
  toUIMessageStream,
  validateUIMessages,
  wrapLanguageModel,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
  type UIMessageChunk,
} from 'ai'
import { retryWithoutToolImages } from '@layernorm/overlay-agent-bridge-protocol'
import { LocalToolExecutor } from './local-tools.js'
import { LocalTerminals, localTerminalsRoot } from './local-tools-terminal.js'
import { TurnAccess, modelTokenRefused, toolsTokenRefused, type RenewAccess } from './private-threads-access.js'
import { listProviderModels, modelContextWindow } from './private-threads-models.js'
import { createOverlayRelayModel } from './private-threads-overlay-model.js'
import {
  SummaryBoundary,
  createContextCompaction,
  instructionsWithSummary,
  loadThreadContext,
} from './private-threads-context.js'
import { REPLY_PART_BYTES, REPLY_PART_IMAGE_BYTES, SEARCH_WAIT_MS } from './private-threads-limits.js'
import { answerApprovals, closeOpenCalls, jsonWithoutImages, pendingApprovals } from './private-threads-messages.js'
import { ProgressCheck, stuckMessage } from './private-threads-progress.js'
import { RECALL_INSTRUCTIONS, recallTools } from './private-threads-recall.js'
import { connectOverlayTools, withOverlayTools, type OverlayToolsConnection } from './private-threads-overlay-tools.js'
import { LocalMcpServers, type LocalMcpTurn } from './private-threads-local-mcp.js'
import { IMAGE_NOT_KEPT, privateComputerTools, SCREENSHOT_NOT_KEPT } from './private-threads-tools.js'
import { titleFrom, writeTitle } from './private-threads-title.js'
import { PrivateThreadStore } from './private-threads-store.js'
import {
  privateRequestSchema,
  type ParsedPrivateRequest,
  type PrivateAccessKind,
  type PrivateEvent,
  type PrivateRequest,
  type PrivateTurnModel,
  type PrivateResults,
  type PrivateThread,
  type PrivateThreadOwner,
  type PrivateUIMessage,
} from './private-threads-protocol.js'

const DEFAULT_TITLE = 'New thread'

type SendRequest = Extract<ParsedPrivateRequest, { method: 'send' }>
type Run = { turnId: string; owner: PrivateThreadOwner; controller: AbortController; done: Promise<void> }

export type PrivateThreadServiceOptions = {
  store: PrivateThreadStore
  /** Holds terminal sessions and the browser profile of private runs. */
  stateDirectory: string
  emit: (event: PrivateEvent) => void
  /** Tests replace the model; production builds it from the person's key or Overlay's relay. */
  createModel?: (model: PrivateTurnModel, fetch?: typeof globalThis.fetch) => LanguageModel
  /** Asks Overlay Desktop for a new token for a running turn. Without it, a turn's tokens aren't renewed. */
  renewAccess?: (request: { turnId: string; kind: PrivateAccessKind }, signal: AbortSignal) => ReturnType<RenewAccess>
  listModels?: typeof listProviderModels
  /** Tests replace the connection to Overlay's MCP server. */
  connectOverlayTools?: typeof connectOverlayTools
  /** Tests shrink the context window to exercise compaction. */
  contextWindow?: (model: PrivateTurnModel) => Promise<number>
  /** MCP servers on this computer; tests pass one with a fixture server or a fake connection. */
  localMcp?: LocalMcpServers
  log?: (message: string) => void
}

/**
 * Runs private threads in this process with this computer's tools. A turn starts from what is saved here, never from
 * the page, and reads only what its model is sent. The reply is saved after every step, so quitting keeps everything up
 * to the last finished step.
 */
export class PrivateThreadService {
  private readonly runs = new Map<string, Run>()
  /** Terminal sessions each thread started, kept while it waits for an approval. */
  private readonly terminals = new Map<string, Set<string>>()
  /** Titles being written. They run beside the reply, so neither waits for the other. */
  private readonly titles = new Map<string, { controller: AbortController; done: Promise<void> }>()
  /** Earlier parts of replies that are still going, whose images are dropped when the reply ends. */
  private readonly openReplies = new Map<string, string[]>()
  private readonly localMcp: LocalMcpServers
  /** Threads whose text is being indexed, one batch at a time. */
  private readonly indexing = new Map<string, Promise<void>>()
  /** Deletions that were cut off when the host last quit. */
  private readonly resumedDeletes: Promise<unknown>
  private closing = false

  constructor(private readonly options: PrivateThreadServiceOptions) {
    this.localMcp = options.localMcp ?? new LocalMcpServers({ log: options.log })
    this.resumedDeletes = Promise.all(options.store.deleting().map(threadId => this.finishDelete(threadId)))
  }

  async handle<M extends PrivateRequest['method']>(input: PrivateRequest & { method: M }): Promise<PrivateResults[M]> {
    const request = privateRequestSchema.parse(input)
    return await this.dispatch(request) as PrivateResults[M]
  }

  private async dispatch(request: ParsedPrivateRequest): Promise<PrivateResults[keyof PrivateResults]> {
    const { store } = this.options
    switch (request.method) {
      case 'list': {
        const { userId, workspaceId } = request.owner
        const running = [...this.runs].filter(([, run]) => run.owner.userId === userId && run.owner.workspaceId === workspaceId)
        return { ...store.list(request.owner, request.after), running: running.map(([threadId]) => threadId) }
      }
      case 'get': {
        const thread = this.owned(request)
        const running = this.runs.has(thread.id)
        // A reply that can still go on must be complete: the page adds to it, and its requests can be answered.
        const whole = (message: PrivateUIMessage, latest: boolean) =>
          request.whole === true || (latest && (running || pendingApprovals(message).length > 0))
        return { thread, ...store.page(thread.id, request.page, whole), running }
      }
      case 'pieces':
        return store.pieces(this.owned(request).id, request.messageId, request.revision, request.from)
      case 'part':
        return store.partSlice(this.owned(request).id, request.messageId, request.revision, request.part, request.from)
      case 'activity':
        return store.activity(this.owned(request).id, request.before)
      case 'search':
        return await this.search(this.owned(request).id, request)
      case 'edits':
        return store.edits(this.owned(request).id, request.after)
      case 'create': {
        if (store.get(request.owner, request.threadId)) throw new Error('A thread with this id already exists.')
        const now = Date.now()
        const thread = store.create({
          ...request.owner, id: request.threadId, agentId: request.agentId, title: request.title,
          folder: request.folder, model: request.model, createdAt: now, updatedAt: now,
        })
        this.options.emit({ kind: 'threads', owner: request.owner })
        return { thread }
      }
      case 'send':
        return this.send(request)
      case 'stop': {
        const run = this.runs.get(request.threadId)
        if (!run || !store.get(request.owner, request.threadId)) return { stopped: false }
        run.controller.abort()
        await run.done
        return { stopped: true }
      }
      case 'update': {
        this.owned(request)
        if (request.folder !== undefined && store.hasMessages(request.threadId)) {
          throw new Error('The folder is fixed once the thread has a message.')
        }
        const thread = store.update(request.owner, request.threadId, {
          ...(request.title ? { title: request.title } : {}),
          ...(request.folder !== undefined ? { folder: request.folder } : {}),
        })
        if (!thread) throw new Error('This private thread is not on this computer.')
        this.options.emit({ kind: 'threads', owner: request.owner })
        return { thread }
      }
      case 'delete': {
        if (!store.get(request.owner, request.threadId)) return { deleted: false }
        const run = this.runs.get(request.threadId)
        if (run) { run.controller.abort(); await run.done }
        await this.stopTitle(request.threadId)
        const deleted = store.startDelete(request.owner, request.threadId)
        if (deleted) await Promise.all([this.finishDelete(request.threadId), this.stopTerminals(request.threadId)])
        this.openReplies.delete(request.threadId)
        if (deleted) this.options.emit({ kind: 'threads', owner: request.owner, deletedThreadId: request.threadId })
        return { deleted }
      }
      case 'models':
        return { models: await (this.options.listModels ?? listProviderModels)(request.provider, request.apiKey) }
      case 'mcpCheck':
        return await this.localMcp.check(request.server)
      case 'mcpStop':
        return { stopped: await this.localMcp.stop(request.serverId) }
    }
  }

  private owned(request: { owner: PrivateThreadOwner; threadId: string }): PrivateThread {
    const thread = this.options.store.get(request.owner, request.threadId)
    if (!thread) throw new Error('This private thread is not on this computer.')
    return thread
  }

  private send(request: SendRequest): PrivateResults['send'] {
    const { store } = this.options
    const thread = this.owned(request)
    if (this.runs.has(thread.id)) throw new Error('This thread is already running. Stop it first.')
    const said = this.saveInput(thread.id, request.input)
    const model = `${request.model.provider}/${request.model.modelId}`
    const title = said && thread.title === DEFAULT_TITLE ? titleFrom([said]) : null
    if (title || thread.model !== model) {
      store.update(request.owner, thread.id, { model, ...(title ? { title } : {}) })
      this.options.emit({ kind: 'threads', owner: request.owner })
    }

    if (said && title) this.startTitle(request, [said], title)

    const controller = new AbortController()
    const run: Run = { turnId: request.turnId, owner: request.owner, controller, done: Promise.resolve() }
    this.runs.set(thread.id, run)
    run.done = this.execute(request, controller.signal)
    return { turnId: request.turnId }
  }

  /** Saves what the page adds: a new message, which is returned, or answers checked against the latest saved reply. */
  private saveInput(threadId: string, input: SendRequest['input']): PrivateUIMessage | null {
    const { store } = this.options
    const latest = store.latest(threadId)
    if ('approvals' in input) {
      store.saveMessage(threadId, answerApprovals(latest, input.approvals))
      return null
    }
    const message: PrivateUIMessage = { id: input.message.id, role: 'user', parts: [{ type: 'text', text: input.message.text }] }
    const saved = store.message(threadId, message.id)
    if (saved) {
      // Sending the same unanswered message again tries it again. Nothing already saved can be replaced.
      const same = saved.role === 'user' && saved.id === latest?.id && saved.parts.map(part => part.type === 'text' ? part.text : '').join('') === input.message.text
      if (!same) throw new Error('This message was already sent.')
      return saved
    }
    // The new message passes by anything the last reply was still waiting for.
    if (latest?.role === 'assistant') store.saveMessage(threadId, withoutImages(closeOpenCalls(latest)))
    store.saveMessage(threadId, message)
    return message
  }

  private async execute(request: SendRequest, stopped: AbortSignal): Promise<void> {
    const { emit, store } = this.options
    const { threadId, turnId } = request
    emit({ kind: 'turn', threadId, turnId, state: 'running' })
    const executor = new LocalToolExecutor({
      stateDirectory: this.options.stateDirectory,
      grant: () => ({ mode: 'selected_roots', roots: request.roots }),
    })
    let failure: string | undefined
    // Losing access to Overlay ends the turn like Stop does, but says why.
    const refused = new AbortController()
    const signal = AbortSignal.any([stopped, refused.signal])
    const access = (kind: PrivateAccessKind, given: { url: string; token: string; expiresAt?: number }) => new TurnAccess({
      ...given, signal,
      renew: renewSignal => this.options.renewAccess
        ? this.options.renewAccess({ turnId, kind }, renewSignal)
        : Promise.reject(new Error('This turn’s access can’t be renewed.')),
      // A server that refuses the first connection leaves the turn without Overlay's tools, as before.
      refusedToken: (headers, body) => kind === 'model' ? modelTokenRefused(headers, body) : overlay !== null && toolsTokenRefused(headers),
      onRefused: (error) => {
        failure = publicError(error)
        refused.abort(error)
      },
    })
    let overlay: OverlayToolsConnection | null = null
    const modelAccess = request.model.provider === 'overlay' ? access('model', request.model.relay) : null
    let localMcp: LocalMcpTurn | null = null
    let contextWindow: number
    try {
      ;[overlay, localMcp, contextWindow] = await Promise.all([
        (this.options.connectOverlayTools ?? connectOverlayTools)(request.overlay, {
          signal,
          fetch: request.overlay ? access('tools', request.overlay).fetch : fetch,
          onUnavailable: (reason) => this.options.log?.(`Overlay tools unavailable for this turn: ${publicError(reason)}`),
        }),
        request.localMcp?.length ? this.localMcp.open(request.localMcp, { signal, approvalMode: request.approvalMode }) : null,
        (this.options.contextWindow ?? modelContextWindow)(request.model),
      ])
      const computerTools = privateComputerTools({
        executor, approvalMode: request.approvalMode, abortSignal: signal,
        onTerminalStarted: (id) => this.rememberTerminal(threadId, id),
      })
      await this.reply({
        threadId, contextWindow, signal,
        model: withImageRecovery((this.options.createModel ?? createModel)(request.model, modelAccess?.fetch)),
        instructions: instructionsFor(request, overlay, localMcp),
        tools: withLocalMcpTools(withOverlayTools({ ...computerTools, ...recallTools(store, threadId, () => this.indexText(threadId)) }, overlay), localMcp),
        emit: chunk => emit({ kind: 'chunk', threadId, turnId, chunk }),
        onError: (error) => failure ??= publicError(error),
      })
    } catch (error) {
      if (!signal.aborted) failure ??= publicError(error)
    } finally {
      localMcp?.release()
      // An approval ends this turn and continues in the next one, which may type into a session started here.
      const waiting = !signal.aborted && !failure && pendingApprovals(store.latest(threadId)).length > 0
      await Promise.all([waiting ? undefined : this.stopTerminals(threadId), overlay?.close()])
      try {
        if (!waiting) this.closeReply(threadId)
        // This turn's messages, so a later search doesn't wait. Anything left is indexed then.
        if (store.keepsSearch(threadId)) store.indexNextText(threadId)
      } catch (error) {
        failure ??= publicError(error)
      }
    }
    // Before the page hears, so it can send again at once.
    this.runs.delete(threadId)
    emit({ kind: 'turn', threadId, turnId, state: stopped.aborted ? 'stopped' : failure ? 'error' : 'finished', ...(failure ? { error: failure } : {}) })
  }

  /**
   * Runs the model and its tools until it has answered. A long reply is saved as several messages, each with its own
   * run of the agent loop that continues from the same model messages. That bounds what one step saves, what the page
   * copies on every update and what the loop keeps in memory, so a step costs the same however long the reply gets.
   */
  private async reply(turn: {
    threadId: string
    contextWindow: number
    signal: AbortSignal
    model: LanguageModel
    instructions: string
    tools: ToolSet
    emit: (chunk: UIMessageChunk) => void
    onError: (error: unknown) => string
  }): Promise<void> {
    const { store } = this.options
    const { threadId, signal, model, tools, onError } = turn
    const context = await loadThreadContext({ store, threadId, model, contextWindow: turn.contextWindow, abortSignal: signal })
    const last = context.messages.at(-1)
    let continuing = last?.role === 'assistant' ? last : undefined
    // A turn that was cut off may have left images behind.
    const messages = withoutToolImages(context.messages, { keepLast: true })
    messages.forEach((message, index) => { if (message !== context.messages[index]) store.saveMessage(threadId, message) })
    const closed = context.messages.filter(message => message !== continuing && message.id !== context.openingId)
    const boundary = new SummaryBoundary(closed.map(({ id, parts }) => ({ id, modelMessages: parts.some(part => part.type !== 'step-start') ? 1 : 0 })))
    let summary = context.summary
    const compact = createContextCompaction({
      model, tools, contextWindow: turn.contextWindow, instructions: turn.instructions, previousSummary: summary, abortSignal: signal,
      onCompacted: (written, kept, steps) => {
        summary = written
        store.saveSummary(threadId, { summary, throughMessageId: boundary.after(kept, steps) ?? store.summary(threadId)?.throughMessageId ?? null })
      },
    })

    signal.throwIfAborted()

    const progress = new ProgressCheck()
    let stuck: number | null = null
    let carried = await convertToModelMessages(
      await validateUIMessages({ messages, tools: tools as never }), { tools },
    )
    for (;;) {
      const original = continuing
      const messageId = original?.id ?? `msg_${randomUUID()}`
      const size = partSize(original?.parts ?? [])
      let sent: ModelMessage[] = []
      let next: ModelMessage[] | null = null
      let partSteps = 0
      const { stream: chunks } = streamText({
        model,
        instructions: instructionsWithSummary(turn.instructions, summary),
        messages: carried,
        tools,
        abortSignal: signal,
        // Asked only when the model wants another step. A run may take any number of steps: it ends when the model is
        // done, on Stop, on an error (such as too little budget) or with a question when it's stuck.
        stopWhen: ({ steps }) => {
          const step = steps.at(-1)!
          stuck = progress.add(step.content as Parameters<ProgressCheck['add']>[0])
          if (stuck !== null) return true
          size.add(step.content)
          if (!size.full()) return false
          partSteps = steps.length
          next = [...sent, ...step.response.messages]
          return true
        },
        prepareStep: async (step) => {
          const compacted = await compact(step)
          sent = compacted?.messages ?? step.messages
          return compacted
        },
        // Errors reach the page through the stream. The default logs them whole, with the conversation that was sent.
        onError: () => undefined,
      })
      const save = ({ responseMessage }: { responseMessage: PrivateUIMessage }) => {
        if (responseMessage.parts.length > 0) store.saveMessage(threadId, responseMessage)
      }
      const stream = createUIMessageStream({
        originalMessages: original ? [original] : [],
        generateId: () => messageId,
        execute: ({ writer }) => writer.merge(toUIMessageStream({ stream: chunks, tools, onError }) as never),
        onError,
        // Saved before the page sees the step end, so whatever it then reads includes it.
        onStepEnd: save,
        onEnd: save,
      })
      const reader = stream.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        turn.emit(value as UIMessageChunk)
      }
      this.openReplies.set(threadId, [...this.openReplies.get(threadId) ?? [], messageId])
      if (stuck !== null && !signal.aborted) return this.askToContinue(threadId, stuck, turn.emit)
      if (!next || signal.aborted) return
      boundary.close(messageId, partSteps)
      carried = next
      continuing = undefined
    }
  }

  /** Ends a stuck turn with a question, saved and streamed like any reply. The person answers with an ordinary message. */
  private askToContinue(threadId: string, cycle: number, emit: (chunk: UIMessageChunk) => void): void {
    const text = stuckMessage(cycle)
    const messageId = `msg_${randomUUID()}`
    this.options.store.saveMessage(threadId, { id: messageId, role: 'assistant', parts: [{ type: 'text', text, state: 'done' }] })
    emit({ type: 'start', messageId })
    emit({ type: 'text-start', id: messageId })
    emit({ type: 'text-delta', id: messageId, delta: text })
    emit({ type: 'text-end', id: messageId })
    emit({ type: 'finish' })
  }

  /** The turn is over: its calls can't finish, its images have been seen, and later turns must not send them again. */
  private closeReply(threadId: string): void {
    const { store } = this.options
    const latest = store.latest(threadId)
    if (latest?.role === 'assistant') store.saveMessage(threadId, withoutImages(closeOpenCalls(latest)))
    for (const id of this.openReplies.get(threadId) ?? []) {
      const part = store.message(threadId, id)
      if (part) store.saveMessage(threadId, withoutImages(part))
    }
    this.openReplies.delete(threadId)
  }

  /** Replaces the placeholder title with a written one, unless the person renamed the thread first. */
  private startTitle(request: SendRequest, messages: PrivateUIMessage[], placeholder: string): void {
    const { store, emit, log } = this.options
    const { owner, threadId } = request
    const controller = new AbortController()
    const write = async () => {
      const title = await writeTitle((this.options.createModel ?? createModel)(request.model), messages, controller.signal)
      if (!title || controller.signal.aborted || store.get(owner, threadId)?.title !== placeholder) return
      store.update(owner, threadId, { title })
      emit({ kind: 'threads', owner })
    }
    const done = write()
      .catch((error: unknown) => { if (!controller.signal.aborted) log?.(`Title not written: ${publicError(error)}`) })
      .finally(() => { if (this.titles.get(threadId)?.controller === controller) this.titles.delete(threadId) })
    this.titles.set(threadId, { controller, done })
  }

  /** One batch at a time, so other threads keep running. Quitting leaves the rest for the next start. */
  private async finishDelete(threadId: string): Promise<void> {
    while (!this.closing && this.options.store.deleteNext(threadId)) await setImmediate()
  }

  /** Indexes everything not indexed yet. Batches let other threads run in between, and quitting or deleting stops them. */
  private indexText(threadId: string): Promise<void> {
    const running = this.indexing.get(threadId)
    if (running) return running
    const run = async () => {
      while (!this.closing && this.options.store.indexNextText(threadId)) await setImmediate()
    }
    const done = run().finally(() => { this.indexing.delete(threadId) })
    this.indexing.set(threadId, done)
    return done
  }

  /** Waits briefly for indexing, which goes on afterwards, and says when it isn't finished. */
  private async search(threadId: string, request: { owner: PrivateThreadOwner; words: string; after?: string }): Promise<PrivateResults['search']> {
    const timer = new AbortController()
    await Promise.race([this.indexText(threadId), wait(SEARCH_WAIT_MS, undefined, { signal: timer.signal }).catch(() => undefined)])
    timer.abort()
    const { store } = this.options
    // The thread may have been deleted meanwhile, or a running reply saved again, which the first of these picks up.
    this.owned({ owner: request.owner, threadId })
    store.indexNextText(threadId)
    return store.searchMessages(threadId, request.words, request.after)
  }

  private async stopTitle(threadId: string): Promise<void> {
    const title = this.titles.get(threadId)
    title?.controller.abort()
    await title?.done
  }

  private rememberTerminal(threadId: string, id: string): void {
    const ids = this.terminals.get(threadId) ?? new Set<string>()
    this.terminals.set(threadId, ids.add(id))
  }

  /** Stops the sessions one thread started. Sessions of other threads keep running. */
  private async stopTerminals(threadId: string): Promise<void> {
    const ids = this.terminals.get(threadId)
    this.terminals.delete(threadId)
    if (ids) await new LocalTerminals(localTerminalsRoot(this.options.stateDirectory)).stopAll(ids).catch(() => undefined)
  }

  /** Stops every run; their transcripts are already saved up to the last step. */
  async shutdown(): Promise<void> {
    this.closing = true
    await Promise.allSettled([this.resumedDeletes, ...this.indexing.values()])
    for (const run of this.runs.values()) run.controller.abort()
    await Promise.allSettled([...this.runs.values()].map(run => run.done))
    await Promise.all([...this.titles.keys()].map(threadId => this.stopTitle(threadId)))
    await Promise.all([...this.terminals.keys()].map(threadId => this.stopTerminals(threadId)))
    await this.localMcp.shutdown()
  }
}

/** `relayFetch` adds the turn's access to Overlay's relay and renews it. */
export function createModel(model: PrivateTurnModel, relayFetch?: typeof fetch): LanguageModel {
  switch (model.provider) {
    case 'anthropic': return createAnthropic({ apiKey: model.apiKey })(model.modelId)
    case 'openai': return createOpenAI({ apiKey: model.apiKey })(model.modelId)
    case 'google': return createGoogleGenerativeAI({ apiKey: model.apiKey })(model.modelId)
    case 'openrouter': return createOpenRouter({ apiKey: model.apiKey })(model.modelId)
    case 'overlay': return createOverlayRelayModel(model.modelId, model.relay, relayFetch)
  }
}

/** A provider can refuse a request because of an image a tool returned. Send it once more without those images. */
export function withImageRecovery(model: LanguageModel): LanguageModel {
  if (typeof model === 'string') return model
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]['model'],
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: ({ params, model: inner }) => retryWithoutToolImages(params, next => inner.doGenerate(next)),
      wrapStream: ({ params, model: inner }) => retryWithoutToolImages(params, next => inner.doStream(next)),
    },
  })
}

/** Local MCP tools are named `server__tool`, so they never take the name of a computer or Overlay tool. */
function withLocalMcpTools(tools: ToolSet, localMcp: LocalMcpTurn | null): ToolSet {
  if (!localMcp) return tools
  const merged: ToolSet = { ...tools }
  for (const [name, definition] of Object.entries(localMcp.tools)) if (!(name in merged)) merged[name] = definition
  return merged
}

function instructionsFor(request: SendRequest, overlay: OverlayToolsConnection | null, localMcp: LocalMcpTurn | null): string {
  const os = platform() === 'darwin' ? 'macOS' : platform() === 'win32' ? 'Windows' : 'Linux'
  return [
    `You are ${request.agent.name}, an agent in Overlay.`,
    request.agent.instructions?.trim() ?? '',
    [
      'This thread is private: it runs on the person\'s own computer and is not saved to Overlay\'s cloud.',
      `You work on this ${os} computer with the computer tools, in these folders: ${request.roots.join(', ')}.`,
      `The person's home folder is ${homedir()}. Use absolute paths.`,
      `Today is ${new Date().toDateString()}.`,
      RECALL_INSTRUCTIONS,
      'Work step by step, check your results, and finish with a short summary of what you did.',
    ].join('\n'),
    overlay && Object.keys(overlay.tools).length > 0 ? overlay.instructions : '',
    localMcp?.instructions ?? '',
  ].filter(Boolean).join('\n\n')
}

/**
 * Drops screenshots and viewed images from finished turns; the tool row keeps its size and the model is told to take a new one.
 * `keepLast` keeps the images of a turn that is continuing (an approval answered mid-turn).
 */
export function withoutToolImages(messages: PrivateUIMessage[], options: { keepLast: boolean }): PrivateUIMessage[] {
  return messages.map((message, index) => {
    if (message.role !== 'assistant' || (options.keepLast && index === messages.length - 1)) return message
    let changed = false
    const parts = message.parts.map((part) => {
      const output = (part as { type: string; output?: unknown }).output
      if ((part.type !== 'tool-computer_screenshot' && part.type !== 'tool-computer_view_image') || !output || typeof output !== 'object' || !('imageBase64' in output)) return part
      changed = true
      const { imageBase64: _image, ...rest } = output as Record<string, unknown>
      void _image
      return { ...part, output: { ...rest, message: part.type === 'tool-computer_screenshot' ? SCREENSHOT_NOT_KEPT : IMAGE_NOT_KEPT } }
    })
    return changed ? { ...message, parts } as PrivateUIMessage : message
  })
}

function withoutImages(message: PrivateUIMessage): PrivateUIMessage {
  return withoutToolImages([message], { keepLast: false })[0]!
}

/** How big the open part of a reply is, and whether the next step belongs in a new one. */
function partSize(parts: unknown) {
  let bytes = 0
  let images = 0
  const add = (content: unknown) => {
    bytes += Buffer.byteLength(jsonWithoutImages(content, (characters) => { images += characters }))
  }
  add(parts)
  return { add, full: () => bytes >= REPLY_PART_BYTES || images >= REPLY_PART_IMAGE_BYTES }
}

/** Provider errors can echo request details; keep the message and drop anything that looks like a key. */
function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/(sk|key|pk|AIza)[-_A-Za-z0-9]{12,}/g, '[redacted]')
    .replace(/ovmcu_[a-z]_[-_.A-Za-z0-9]+/g, '[redacted]')
    .replace(/ovlp_[A-Za-z0-9]+/g, '[redacted]')
    .slice(0, 1_000) || 'The model call failed.'
}

export function privateThreadsDatabasePath(stateDirectory: string): string {
  return join(stateDirectory, 'private-threads.sqlite')
}
