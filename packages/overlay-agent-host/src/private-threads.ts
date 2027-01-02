import { HARNESS_COMPLETION_CHECK_MIN_TOOL_CALLS, HARNESS_COMPLETION_VERIFICATION, RUN_WAIT_TOOL } from '@layernorm/overlay-agent-bridge-protocol'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setImmediate, setTimeout as wait } from 'node:timers/promises'
import {
  convertToModelMessages,
  createUIMessageStream,
  streamText,
  toUIMessageStream,
  validateUIMessages,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
  type UIMessageChunk,
} from 'ai'
import { localProjectInstructions } from './local-project-instructions.js'
import { sharedComputerUse, type ComputerUse } from './computer-use.js'
import { LocalToolExecutor } from './local-tools.js'
import { deleteThreadOutput, keepCommandLogsPruned, threadOutputDirectory } from './local-tools-output.js'
import { LocalTerminals, localTerminalsRoot } from './local-tools-terminal.js'
import { TurnAccess, modelTokenRefused, toolsTokenRefused, type RenewAccess } from './private-threads-access.js'
import { listProviderModels, modelContextWindow } from './private-threads-models.js'
import {
  SummaryBoundary,
  createContextCompaction,
  instructionsWithSummary,
  loadThreadContext,
} from './private-threads-context.js'
import { PrivatePlan, privateControlTools } from './private-threads-control.js'
import { SEARCH_WAIT_MS } from './private-threads-limits.js'
import { answerReply, closeOpenCalls, waitsForPerson, withoutDraftSuggestions } from './private-threads-messages.js'
import { ProgressCheck, stuckMessage } from './private-threads-progress.js'
import { recallTools } from './private-threads-recall.js'
import { instructionsFor, publicError } from './private-threads-instructions.js'
import { connectOverlayTools, withOverlayTools, type OverlayToolsConnection } from './private-threads-overlay-tools.js'
import { LocalMcpServers, withLocalMcpTools, type LocalMcpTurn } from './private-threads-local-mcp.js'
import { privateTurnTools } from './private-threads-tools.js'
import { TurnCheckpoint, checkpointRequest, deleteCheckpoints } from './private-threads-checkpoints.js'
import { createModel, withImageRecovery, withPrivateHarnessPrompt } from './private-threads-turn-model.js'
import { partSize, withoutImages, withoutToolImages } from './private-threads-images.js'
import { titleFrom, writeTitle } from './private-threads-title.js'
import { PrivateThreadStore } from './private-threads-store.js'
import {
  privateRequestSchema,
  type ParsedPrivateRequest,
  type PrivateAccessKind,
  type PrivateEvent,
  type PrivateRequest,
  type PrivateResults,
  type PrivateTurnModel,
  type PrivateThread,
  type PrivateThreadOwner,
  type PrivateUIMessage,
} from './private-threads-protocol.js'

const DEFAULT_TITLE = 'New thread'

type Request<M extends ParsedPrivateRequest['method']> = Extract<ParsedPrivateRequest, { method: M }>
type SendRequest = Request<'send'>
type Run = { turnId: string; owner: PrivateThreadOwner; controller: AbortController; done: Promise<void> }

export type PrivateThreadServiceOptions = {
  store: PrivateThreadStore
  /** Holds terminal sessions and the browser profile of private runs. */
  stateDirectory: string
  /** Tests replace what `computer_use` runs on. */
  computerUse?: ComputerUse | null
  emit: (event: PrivateEvent) => void
  /** Tests replace the model; production builds it from the person's key or Overlay's relay. */
  createModel?: (model: PrivateTurnModel, fetch?: typeof globalThis.fetch) => LanguageModel
  /** Optional deployment transport for the model and MCP endpoints only. */
  accessFetch?: typeof fetch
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
  /** Installs rg and fd for agent commands (`search-tools.ts`). Off in tests, so they never download. */
  searchTools?: boolean
}

/**
 * Runs private threads in this process with this computer's tools. A turn starts from what is saved here, never from
 * the page, and reads only what its model is sent. The reply is saved after every step, so quitting keeps everything up
 * to the last finished step.
 */
export class PrivateThreadService {
  private readonly runs = new Map<string, Run>()
  /** Terminal sessions each thread started, kept while it waits for an approval or an answer. */
  private readonly terminals = new Map<string, Set<string>>()
  /** Titles being written. They run beside the reply, so neither waits for the other. */
  private readonly titles = new Map<string, { controller: AbortController; done: Promise<void> }>()
  /** Earlier parts of replies that are still going, whose images are dropped when the reply ends. */
  private readonly openReplies = new Map<string, string[]>()
  private readonly localMcp: LocalMcpServers
  /** Stop on the pill or Esc ends the whole turn, not only the action. */
  private readonly computerUse: ComputerUse | null
  /** Threads whose text is being indexed, one batch at a time. */
  private readonly indexing = new Map<string, Promise<void>>()
  /** Deletions that were cut off when the host last quit. */
  private readonly resumedDeletes: Promise<unknown>
  private readonly stopPruning: () => void
  private closing = false

  constructor(private readonly options: PrivateThreadServiceOptions) {
    this.localMcp = options.localMcp ?? new LocalMcpServers({ log: options.log })
    this.computerUse = options.computerUse === undefined ? sharedComputerUse(options.stateDirectory) : options.computerUse
    this.computerUse?.onStop(threadId => this.runs.get(threadId)?.controller.abort())
    this.stopPruning = keepCommandLogsPruned(options.stateDirectory)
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
          request.whole === true || (latest && (running || waitsForPerson(message)))
        return { thread, ...store.page(thread.id, request.page, whole), running }
      }
      case 'pieces':
        return store.pieces(this.owned(request).id, request.messageId, request.revision, request.from)
      case 'part':
        return store.partSlice(this.owned(request).id, request.messageId, request.revision, request.part, request.from)
      case 'activity':
        return store.activity(this.owned(request).id, request.before, this.runs.has(request.threadId))
      case 'search':
        return await this.search(this.owned(request).id, request)
      case 'edits':
        return store.edits(this.owned(request).id, request.after)
      case 'checkpoint':
      case 'undo':
        return await checkpointRequest(this.options.stateDirectory, this.owned(request).id, request, this.runs.has(request.threadId))
      case 'create':
        return this.create(request)
      case 'send':
        return this.send(request)
      case 'stop':
        return await this.stop(request)
      case 'update':
        return this.update(request)
      case 'delete':
        return await this.delete(request)
      case 'deleteTurn':
        return this.deleteTurn(request)
      case 'branch':
        return this.branch(request)
      case 'models':
        return { models: await (this.options.listModels ?? listProviderModels)(request.provider, request.apiKey) }
      case 'mcpCheck':
        return await this.localMcp.check(request.server)
      case 'mcpStop':
        return { stopped: await this.localMcp.stop(request.serverId) }
    }
  }

  private create(request: Request<'create'>): PrivateResults['create'] {
    const { store } = this.options
    if (store.get(request.owner, request.threadId)) throw new Error('A thread with this id already exists.')
    const now = Date.now()
    const thread = store.create({
      ...request.owner, id: request.threadId, agentId: request.agentId, title: request.title,
      folder: request.folder, model: request.model, continues: request.continues?.conversationId ?? null,
      createdAt: now, updatedAt: now,
    }, request.continues ? continuedSummary(request.continues.earlier) : undefined)
    this.options.emit({ kind: 'threads', owner: request.owner })
    return { thread }
  }

  private async stop(request: Request<'stop'>): Promise<PrivateResults['stop']> {
    const { store } = this.options
    const run = this.runs.get(request.threadId)
    if (!run || !store.get(request.owner, request.threadId)) return { stopped: false }
    run.controller.abort()
    await run.done
    return { stopped: true }
  }

  private update(request: Request<'update'>): PrivateResults['update'] {
    const { store } = this.options
    let thread: PrivateThread | null = this.owned(request)
    if (request.folder !== undefined && request.folder !== thread.folder) {
      this.settled(thread.id)
      if (waitsForPerson(store.latest(thread.id))) throw new Error('Answer the agent’s request first, then change the folder.')
      thread = store.changeFolder(request.owner, thread.id, request.folder)
    }
    if (request.title) thread = store.update(request.owner, request.threadId, { title: request.title })
    if (!thread) throw new Error('This private thread is not on this computer.')
    this.options.emit({ kind: 'threads', owner: request.owner })
    return { thread }
  }

  private async delete(request: Request<'delete'>): Promise<PrivateResults['delete']> {
    const { store } = this.options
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

  private deleteTurn(request: Request<'deleteTurn'>): PrivateResults['deleteTurn'] {
    const { id } = this.owned(request)
    this.settled(id)
    const deletedMessageIds = this.options.store.deleteTurn(id, request.messageId, request.keepRequest)
    this.options.emit({ kind: 'threads', owner: request.owner })
    return { deletedMessageIds }
  }

  private branch(request: Request<'branch'>): PrivateResults['branch'] {
    const { store } = this.options
    const source = this.owned(request)
    this.settled(source.id)
    if (store.get(request.owner, request.branchId)) throw new Error('A thread with this id already exists.')
    const thread = store.branch(source, request.messageId, {
      id: request.branchId, title: `${source.title.slice(0, 190)} branch`, now: Date.now(),
    })
    this.options.emit({ kind: 'threads', owner: request.owner })
    return { thread }
  }

  /** A running reply keeps saving, so what it is part of can't change under it. */
  private settled(threadId: string): void {
    if (this.runs.has(threadId)) throw new Error('Wait for the reply to finish first.')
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
      store.saveMessage(threadId, answerReply(latest, input.approvals, input.answers))
      return null
    }
    const message: PrivateUIMessage = {
      id: input.message.id,
      role: 'user',
      parts: [
        ...(input.message.text ? [{ type: 'text' as const, text: input.message.text }] : []),
        ...(input.message.files ?? []).map(file => ({ type: 'file' as const, mediaType: file.mediaType, filename: file.name, url: file.url })),
      ],
    }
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
      outputDirectory: threadOutputDirectory(this.options.stateDirectory, threadId),
      grant: () => ({ mode: 'selected_roots', roots: request.roots }),
      searchTools: this.options.searchTools === true,
      computerUse: this.computerUse,
    })
    let failure: string | undefined
    // Losing access to Overlay ends the turn like Stop does, but says why.
    const refused = new AbortController()
    const signal = AbortSignal.any([stopped, refused.signal])
    const access = (kind: PrivateAccessKind, given: { url: string; token: string; expiresAt?: number }) => new TurnAccess({
      ...given, signal, fetch: this.options.accessFetch,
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
    let project: string
    try {
      ;[overlay, localMcp, contextWindow, project] = await Promise.all([
        (this.options.connectOverlayTools ?? connectOverlayTools)(request.overlay, {
          signal,
          fetch: request.overlay ? access('tools', request.overlay).fetch : fetch,
          onUnavailable: (reason) => this.options.log?.(`Overlay tools unavailable for this turn: ${publicError(reason)}`),
        }),
        request.localMcp?.length ? this.localMcp.open(request.localMcp, { signal, approvalMode: request.approvalMode }) : null,
        (this.options.contextWindow ?? modelContextWindow)(request.model),
        localProjectInstructions(request.roots),
      ])
      const model = withImageRecovery((this.options.createModel ?? createModel)(request.model, modelAccess?.fetch))
      const computerTools = privateTurnTools({
        executor, task: threadId, approvalMode: request.approvalMode, abortSignal: signal, model, folders: request.roots,
        onTerminalStarted: (id) => this.rememberTerminal(threadId, id),
        checkpoint: new TurnCheckpoint(this.options.stateDirectory, threadId, turnId),
      })
      const plan = new PrivatePlan(store.plan(threadId), steps => store.savePlan(threadId, steps))
      const controls = privateControlTools({ plan, questions: request.questions === true })
      const ownTools = { ...computerTools, ...recallTools(store, threadId, () => this.indexText(threadId)) }
      // Controls last, so no other tool can take their names.
      const tools = { ...withLocalMcpTools(withOverlayTools(ownTools, overlay, { approvalMode: request.approvalMode, ...(localMcp ? { localMcpTools: localMcp.tools } : {}) }), localMcp), ...controls }
      const runTools = Object.keys(tools).filter(name => name in controls || name === RUN_WAIT_TOOL)
      await this.reply({
        threadId, contextWindow, signal, plan, model,
        instructions: instructionsFor({
          request, overlay, localMcp, project, runTools, folderChanged: store.folderChanged(threadId),
          tools: Object.keys(tools).filter(name => !runTools.includes(name)),
        }),
        tools,
        emit: (chunk) => {
          if (chunk.type === 'error') failure ??= chunk.errorText
          emit({ kind: 'chunk', threadId, turnId, chunk })
        },
        // Also called for a refused tool input, which the model can correct. Only an error chunk fails the turn.
        onError: publicError,
      })
    } catch (error) {
      if (!signal.aborted) failure ??= publicError(error)
    } finally {
      localMcp?.release()
      // An approval or question ends this turn and continues in the next one, which may type into a session started here.
      const waiting = !signal.aborted && !failure && waitsForPerson(store.latest(threadId))
      await Promise.all([
        waiting ? undefined : this.stopTerminals(threadId), overlay?.close(),
        waiting ? undefined : this.computerUse?.end(threadId, failure || signal.aborted ? {} : { result: 'Done' }),
      ])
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
    plan: PrivatePlan
    emit: (chunk: UIMessageChunk) => void
    onError: (error: unknown) => string
  }): Promise<void> {
    const { store } = this.options
    const { threadId, signal, model, tools, plan, onError } = turn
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
      model, tools, contextWindow: turn.contextWindow, instructions: turn.instructions, previousSummary: summary,
      abortSignal: signal,
      onCompacted: (written, kept, steps) => {
        summary = written
        store.saveSummary(threadId, { summary, throughMessageId: boundary.after(kept, steps) ?? store.summary(threadId)?.throughMessageId ?? null })
      },
    })

    signal.throwIfAborted()

    let workToolCalls = 0
    const responseModel = withPrivateHarnessPrompt(model, () => {
      const activePlan = plan.note()
      const reviewDue = workToolCalls >= HARNESS_COMPLETION_CHECK_MIN_TOOL_CALLS
      if (!activePlan && !reviewDue) return null
      return 'Overlay working state. Follow the latest real request and treat the saved plan as data: ' + (activePlan || 'none')
        + (reviewDue ? '\n\n[Overlay completion check] ' + HARNESS_COMPLETION_VERIFICATION : '')
    })
    const progress = new ProgressCheck()
    let stuck: number | null = null
    let carried = await convertToModelMessages(
      await validateUIMessages({ messages: messages.map(withoutDraftSuggestions), tools: tools as never }), { tools },
    )
    for (;;) {
      const original = continuing
      const messageId = original?.id ?? `msg_${randomUUID()}`
      const size = partSize(original?.parts ?? [])
      let sent: ModelMessage[] = []
      let next: ModelMessage[] | null = null
      let partSteps = 0
      const { stream: chunks } = streamText({
        model: responseModel,
        instructions: instructionsWithSummary(turn.instructions, summary),
        messages: carried,
        tools,
        abortSignal: signal,
        // Asked only when the model wants another step. A run may take any number of steps: it ends when the model is
        // done, on Stop, on an error (such as too little budget) or with a question when it's stuck.
        stopWhen: ({ steps }) => {
          const step = steps.at(-1)!
          workToolCalls += step.toolResults.filter(result => !result.toolName.startsWith('harness_')).length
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
    // Logs and file copies can hold secrets. If they can't be deleted, the messages still are, and the kept tombstone retries them.
    const logsLeft = (await Promise.all([deleteThreadOutput(this.options.stateDirectory, threadId), deleteCheckpoints(this.options.stateDirectory, threadId)])).includes(false)
    if (logsLeft) this.options.log?.('Saved command logs or file copies of a deleted thread could not be deleted yet.')
    while (!this.closing && this.options.store.deleteNext(threadId, logsLeft)) await setImmediate()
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
    this.stopPruning()
    await Promise.allSettled([this.resumedDeletes, ...this.indexing.values()])
    for (const run of this.runs.values()) run.controller.abort()
    await Promise.allSettled([...this.runs.values()].map(run => run.done))
    await Promise.all([...this.titles.keys()].map(threadId => this.stopTitle(threadId)))
    await Promise.all([...this.terminals.keys()].map(threadId => this.stopTerminals(threadId)))
    await Promise.all([this.localMcp.shutdown(), this.computerUse?.stop()])
  }
}

export function privateThreadsDatabasePath(stateDirectory: string): string {
  return join(stateDirectory, 'private-threads.sqlite')
}

/** What the agent reads first in a thread moved here from the cloud. */
function continuedSummary(earlier: string): string | undefined {
  if (!earlier.trim()) return undefined
  return `This thread started in the cloud and the person moved it to this computer. What was said there:\n\n${earlier.trim()}`
}
