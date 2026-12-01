import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import {
  ToolLoopAgent,
  createAgentUIStream,
  readUIMessageStream,
  wrapLanguageModel,
  type LanguageModel,
  type ToolSet,
  type UIMessageChunk,
} from 'ai'
import { retryWithoutToolImages } from '@layernorm/overlay-agent-bridge-protocol'
import { localProjectInstructions } from './local-project-instructions.js'
import { LocalToolExecutor } from './local-tools.js'
import { localCommandOutputDirectory } from './local-tools-output.js'
import { LocalTerminals, localTerminalsRoot } from './local-tools-terminal.js'
import { listProviderModels } from './private-threads-models.js'
import { createOverlayRelayModel } from './private-threads-overlay-model.js'
import {
  contextWindowFor,
  createContextCompaction,
  instructionsWithSummary,
  messagesAfterSummary,
  summaryBoundary,
} from './private-threads-context.js'
import { createStepLimit, PrivatePlan, privateControlTools, settlePrivateMessages, waitsForPerson } from './private-threads-control.js'
import { connectOverlayTools, withOverlayTools, type OverlayToolsConnection } from './private-threads-overlay-tools.js'
import { LocalMcpServers, type LocalMcpTurn } from './private-threads-local-mcp.js'
import { IMAGE_NOT_KEPT, privateComputerTools, SCREENSHOT_NOT_KEPT } from './private-threads-tools.js'
import { titleFrom, writeTitle } from './private-threads-title.js'
import { PrivateThreadStore } from './private-threads-store.js'
import {
  privateRequestSchema,
  type ParsedPrivateRequest,
  type PrivateEvent,
  type PrivateRequest,
  type PrivateTurnModel,
  type PrivateResults,
  type PrivateUIMessage,
} from './private-threads-protocol.js'

/** High enough for long tasks, low enough to stop a run that is going nowhere. Reaching it is shown in the reply. */
const MAX_STEPS = 200
const DEFAULT_TITLE = 'New thread'

type SendRequest = Extract<ParsedPrivateRequest, { method: 'send' }>
type Run = { turnId: string; controller: AbortController; done: Promise<void> }

export type PrivateThreadServiceOptions = {
  store: PrivateThreadStore
  /** Holds terminal sessions and the browser profile of private runs. */
  stateDirectory: string
  emit: (event: PrivateEvent) => void
  /** Tests replace the model; production builds it from the person's key or Overlay's relay. */
  createModel?: (model: PrivateTurnModel) => LanguageModel
  listModels?: typeof listProviderModels
  /** Tests replace the connection to Overlay's MCP server. */
  connectOverlayTools?: typeof connectOverlayTools
  /** Tests shrink the context window to exercise compaction. */
  contextWindow?: number
  /** Tests lower the step limit. */
  maxSteps?: number
  /** MCP servers on this computer; tests pass one with a fixture server or a fake connection. */
  localMcp?: LocalMcpServers
  log?: (message: string) => void
}

/**
 * Runs private threads: one ToolLoopAgent per turn, in this process, with this
 * computer's tools. The transcript is saved after every step, so quitting keeps
 * everything up to the last finished step.
 */
export class PrivateThreadService {
  private readonly runs = new Map<string, Run>()
  /** Terminal sessions each thread started, kept while it waits for an approval or an answer. */
  private readonly terminals = new Map<string, Set<string>>()
  /** Titles being written. They run beside the reply, so neither waits for the other. */
  private readonly titles = new Map<string, { controller: AbortController; done: Promise<void> }>()
  private readonly localMcp: LocalMcpServers

  constructor(private readonly options: PrivateThreadServiceOptions) {
    this.localMcp = options.localMcp ?? new LocalMcpServers({ log: options.log })
  }

  async handle<M extends PrivateRequest['method']>(input: PrivateRequest & { method: M }): Promise<PrivateResults[M]> {
    const request = privateRequestSchema.parse(input)
    return await this.dispatch(request) as PrivateResults[M]
  }

  private async dispatch(request: ParsedPrivateRequest): Promise<PrivateResults[keyof PrivateResults]> {
    const { store } = this.options
    switch (request.method) {
      case 'list':
        return { threads: store.list(request.owner), running: [...this.runs.keys()] }
      case 'get': {
        const thread = store.get(request.owner, request.threadId)
        if (!thread) throw new Error('This private thread is not on this computer.')
        return { thread, messages: store.messages(thread.id), running: this.runs.has(thread.id) }
      }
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
        if (request.folder !== undefined && store.messages(request.threadId).length > 0) {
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
        const run = this.runs.get(request.threadId)
        if (run) { run.controller.abort(); await run.done }
        await this.stopTitle(request.threadId)
        const deleted = store.delete(request.owner, request.threadId)
        if (deleted) await this.stopTerminals(request.threadId)
        if (deleted) await rm(this.outputDirectory(request.threadId), { recursive: true, force: true }).catch(() => undefined)
        if (deleted) this.options.emit({ kind: 'threads', owner: request.owner })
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

  private send(request: SendRequest): PrivateResults['send'] {
    const { store } = this.options
    const thread = store.get(request.owner, request.threadId)
    if (!thread) throw new Error('This private thread is not on this computer.')
    if (this.runs.has(thread.id)) throw new Error('This thread is already running. Stop it first.')
    const settled = settlePrivateMessages(store.messages(thread.id), request.messages as PrivateUIMessage[])
    const messages = withoutToolImages(settled, { keepLast: true })
    store.saveMessages(thread.id, messages)
    const model = `${request.model.provider}/${request.model.modelId}`
    const title = thread.title === DEFAULT_TITLE ? titleFrom(messages) : null
    if (title || thread.model !== model) {
      store.update(request.owner, thread.id, { model, ...(title ? { title } : {}) })
      this.options.emit({ kind: 'threads', owner: request.owner })
    }

    if (title) this.startTitle(request, messages, title)

    const controller = new AbortController()
    const run: Run = { turnId: request.turnId, controller, done: Promise.resolve() }
    this.runs.set(thread.id, run)
    run.done = this.execute(request, messages, controller.signal).finally(() => {
      if (this.runs.get(thread.id) === run) this.runs.delete(thread.id)
    })
    return { turnId: request.turnId }
  }

  private async execute(request: SendRequest, messages: PrivateUIMessage[], signal: AbortSignal): Promise<void> {
    const { emit } = this.options
    const { threadId, turnId } = request
    emit({ kind: 'turn', threadId, turnId, state: 'running' })
    const executor = new LocalToolExecutor({
      stateDirectory: this.options.stateDirectory,
      outputDirectory: this.outputDirectory(threadId),
      grant: () => ({ mode: 'selected_roots', roots: request.roots }),
    })
    let failure: string | undefined
    let overlay: OverlayToolsConnection | null = null
    let localMcp: LocalMcpTurn | null = null
    try {
      const [project, ...connections] = await Promise.all([
        localProjectInstructions(request.roots),
        (this.options.connectOverlayTools ?? connectOverlayTools)(request.overlay, {
          signal,
          onUnavailable: (reason) => this.options.log?.(`Overlay tools unavailable for this turn: ${publicError(reason)}`),
        }),
        request.localMcp?.length ? this.localMcp.open(request.localMcp, { signal, approvalMode: request.approvalMode }) : null,
      ])
      ;[overlay, localMcp] = connections
      const model = withImageRecovery((this.options.createModel ?? createModel)(request.model))
      const instructions = instructionsFor(request, overlay, localMcp, project)
      const plan = new PrivatePlan(messages)
      const controls = privateControlTools({ plan, questions: request.questions === true })
      const tools = { ...withLocalMcpTools(withOverlayTools(privateComputerTools({
        executor, approvalMode: request.approvalMode, abortSignal: signal,
        onTerminalStarted: (id) => this.rememberTerminal(threadId, id),
      }), overlay), localMcp), ...controls }
      const limit = createStepLimit(this.options.maxSteps ?? MAX_STEPS)
      const saved = this.options.store.summary(threadId)
      const agent = new ToolLoopAgent({
        model,
        instructions: instructionsWithSummary(instructions, saved?.summary, plan.note()),
        tools,
        stopWhen: limit.stopWhen,
        prepareStep: createContextCompaction({
          model,
          contextWindow: this.options.contextWindow ?? contextWindowFor(request.model.provider, request.model.modelId),
          instructions,
          tools,
          previousSummary: saved?.summary,
          planNote: () => plan.note(),
          abortSignal: signal,
          onCompacted: (summary) => this.options.store.saveSummary(threadId, { summary, throughMessageId: summaryBoundary(messages) }),
        }),
      })
      const stream = await createAgentUIStream({
        agent,
        uiMessages: messagesAfterSummary(messages, saved),
        abortSignal: signal,
        originalMessages: messages as never,
        // Also called for a refused tool input, which the model can correct. Only an error chunk ends the turn.
        onError: publicError,
      })
      const [forPage, forDisk] = toReadable(stream).pipeThrough(limit.withNotice()).tee()
      const saving = this.persist(threadId, messages, forDisk)
      const reader = forPage.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value.type === 'error') failure = value.errorText
        emit({ kind: 'chunk', threadId, turnId, chunk: value })
      }
      await saving
    } catch (error) {
      if (!signal.aborted) failure = publicError(error)
    } finally {
      localMcp?.release()
      // An approval or a question ends this turn and continues in the next one, which may type into a session started here.
      const waiting = !signal.aborted && !failure && waitsForPerson(this.options.store.messages(threadId))
      await Promise.all([waiting ? undefined : this.stopTerminals(threadId), overlay?.close()])
    }
    emit({ kind: 'turn', threadId, turnId, state: signal.aborted ? 'stopped' : failure ? 'error' : 'finished', ...(failure ? { error: failure } : {}) })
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

  private async stopTitle(threadId: string): Promise<void> {
    const title = this.titles.get(threadId)
    title?.controller.abort()
    await title?.done
  }

  /** Each thread saves its own command logs, so deleting it deletes them too. */
  private outputDirectory(threadId: string): string {
    return join(localCommandOutputDirectory(this.options.stateDirectory), createHash('sha256').update(threadId).digest('hex'))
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

  /** Saves the transcript at every finished step and once more at the end. */
  private async persist(threadId: string, messages: PrivateUIMessage[], stream: ReadableStream<UIMessageChunk>): Promise<void> {
    const last = messages.at(-1)
    const continuing = last?.role === 'assistant' ? last : undefined
    const base = continuing ? messages.slice(0, -1) : messages
    let latest: PrivateUIMessage | undefined = continuing
    let stepsSinceSave = 0
    const save = () => { if (latest) this.options.store.saveMessages(threadId, [...base, latest]) }
    const [steps, snapshots] = stream.tee()
    const counting = (async () => {
      const reader = steps.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        if (value.type === 'finish-step') stepsSinceSave++
      }
    })()
    for await (const message of readUIMessageStream({ stream: snapshots, ...(continuing ? { message: continuing } : {}) })) {
      latest = message
      if (stepsSinceSave > 0) { stepsSinceSave = 0; save() }
    }
    await counting
    // The turn is over: its screenshots have been seen, and keeping them would resend every image on each turn.
    if (latest) this.options.store.saveMessages(threadId, withoutToolImages([...base, latest], { keepLast: false }))
  }

  /** Stops every run; their transcripts are already saved up to the last step. */
  async shutdown(): Promise<void> {
    for (const run of this.runs.values()) run.controller.abort()
    await Promise.allSettled([...this.runs.values()].map(run => run.done))
    await Promise.all([...this.titles.keys()].map(threadId => this.stopTitle(threadId)))
    await Promise.all([...this.terminals.keys()].map(threadId => this.stopTerminals(threadId)))
    await this.localMcp.shutdown()
  }
}

export function createModel(model: PrivateTurnModel): LanguageModel {
  switch (model.provider) {
    case 'anthropic': return createAnthropic({ apiKey: model.apiKey })(model.modelId)
    case 'openai': return createOpenAI({ apiKey: model.apiKey })(model.modelId)
    case 'google': return createGoogleGenerativeAI({ apiKey: model.apiKey })(model.modelId)
    case 'openrouter': return createOpenRouter({ apiKey: model.apiKey })(model.modelId)
    case 'overlay': return createOverlayRelayModel(model.modelId, model.relay)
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

function instructionsFor(request: SendRequest, overlay: OverlayToolsConnection | null, localMcp: LocalMcpTurn | null, project: string): string {
  const os = platform() === 'darwin' ? 'macOS' : platform() === 'win32' ? 'Windows' : 'Linux'
  return [
    `You are ${request.agent.name}, an agent in Overlay.`,
    request.agent.instructions?.trim() ?? '',
    [
      'This thread is private: it runs on the person\'s own computer and is not saved to Overlay\'s cloud.',
      `You work on this ${os} computer with the computer tools, in these folders: ${request.roots.join(', ')}.`,
      `The person's home folder is ${homedir()}. Use absolute paths.`,
      `Today is ${new Date().toDateString()}.`,
      'Work step by step, check your results, and finish with a short summary of what you did.',
    ].join('\n'),
    project,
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

/** Provider errors can echo request details; keep the message and drop anything that looks like a key. */
function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/(sk|key|pk|AIza)[-_A-Za-z0-9]{12,}/g, '[redacted]')
    .replace(/ovmcu_[a-z]_[-_.A-Za-z0-9]+/g, '[redacted]')
    .replace(/ovlp_[A-Za-z0-9]+/g, '[redacted]')
    .slice(0, 1_000) || 'The model call failed.'
}

function toReadable<T>(iterable: AsyncIterable<T>): ReadableStream<T> {
  const iterator = iterable[Symbol.asyncIterator]()
  return new ReadableStream<T>({
    async pull(controller) {
      const { done, value } = await iterator.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() { await iterator.return?.() },
  })
}

export function privateThreadsDatabasePath(stateDirectory: string): string {
  return join(stateDirectory, 'private-threads.sqlite')
}
