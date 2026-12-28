import { chromeLocal } from './chrome-local'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { app, session } from 'electron'
import {
  LOCAL_IMPORT_PREFIX,
  localModelProviders,
  type Events,
  type Input,
  type LocalModelKeys,
  type LocalModelProvider,
  type Results
} from '@overlay/desktop-bridge'
import { emitDesktopEvent } from './desktop-events'
import { resolveEmbeddedHostRuntime } from './embedded-host-config'
import { createLocalHelperEnvironment } from './security/local-helper-process'
import { stopHostProcess } from './stop-host'
import { safeStorageService } from './security/safe-storage-service'
import { ensureLocalComputerWorkFolder } from './local-computer'
import { LocalMcpStore, type LocalMcpInput, type LocalMcpLaunch } from './local-mcp-servers'
import { requestAccess, requestEarlierThread, TurnRenewals, type Access, type AccessKind, type AccessServer } from './private-threads-access'
import { localChatsService } from './local-chats-service'
import { hasPages, legacyInput, wholeList, wholeThread } from './private-threads-legacy'
import { loginShellPath } from './login-shell'
import { getWebShellOrigin, WEB_SHELL_PARTITION } from './web-shell'

/**
 * Threads on this computer run in the bundled Agent Host, started as
 * `overlay-agent-host private` with a Node.js IPC channel and no network port.
 * This process keeps the person's model keys in the system keychain and hands
 * the host only what the run that needs it uses: a key, or a short-lived token
 * for Overlay's model relay. Transcripts stay in the host's SQLite file under the app's
 * data folder.
 */
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }
type HostMessage =
  | { type: 'ready'; protocolVersion?: number; modelSources?: string[]; features?: string[] }
  | { type: 'response'; id: number; ok: true; result: unknown }
  | { type: 'response'; id: number; ok: false; error: string }
  | { type: 'event'; event: HostEvent }
  | { type: 'renew'; id: number; turnId: string; kind: AccessKind }
  | { type: 'cancelRenew'; id: number }
type HostEvent =
  | ({ kind: 'chunk' } & Events['localThreads.chunk'])
  | ({ kind: 'turn' } & Events['localThreads.turn'])
  | { kind: 'threads'; owner: Input<'localThreads.list'>['owner']; deletedThreadId?: string }

const KEY_PREFIX = 'private-model-key-'
/** The bundled host's ready message names this when it can run MCP servers on this computer. */
const LOCAL_MCP_FEATURE = 'overlay-private-local-mcp-servers'
/** The bundled host names this when its private threads can ask questions. */
const QUESTIONS_FEATURE = 'overlay-private-thread-questions'
/** The bundled host's ready message names this when it returns pages and keeps the history itself (protocol 2, 0.10.0 and later). */
const THREAD_PAGES_FEATURE = 'overlay-private-thread-pages'
/** The bundled host names this when it keeps per-turn file checkpoints (`checkpoint` and `undo`). */
const THREAD_UNDO_FEATURE = 'overlay-private-thread-undo'
/** The bundled host names this when a new message can carry images. */
const THREAD_FILES_FEATURE = 'overlay-private-thread-files'
/** The bundled host names this when a thread can continue one of the person's cloud threads. */
const THREAD_MOVES_FEATURE = 'overlay-private-thread-moves'
/** The bundled host names this when a turn can be deleted, retried and branched, and the folder changed at any point. */
const THREAD_TURN_ACTIONS_FEATURE = 'overlay-private-thread-turn-actions'
const MAX_PROTOCOL_VERSION = 2
const START_TIMEOUT_MS = 15_000
/** This app's own server, with its own signed-in session. */
const accessServer: AccessServer = {
  origin: getWebShellOrigin,
  fetch: (url, init) => session.fromPartition(WEB_SHELL_PARTITION).fetch(url, init)
}

class PrivateThreadsService {
  private supported: boolean | null = null
  private readonly features = new Map<string, boolean>()
  private mcpStore: LocalMcpStore | null = null
  /** What the Agent Host says it can call when it starts (0.8.0 and later); older hosts run keys only. */
  private modelSources: string[] = ['key']
  private child: ChildProcess | null = null
  private ready: Promise<void> | null = null
  private nextId = 1
  /** Counts sign-outs, so a send that was getting ready during one doesn't start a run after it. */
  private stops = 0
  private readonly pending = new Map<number, Pending>()
  private readonly renewals = new TurnRenewals(accessServer)

  /** Advertised only when the bundled Agent Host has the `private` command (0.6.0 and later). */
  isSupported(): boolean {
    if (this.supported !== null) return this.supported
    const runtime = resolveEmbeddedHostRuntime({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    })
    try {
      this.supported = Boolean(runtime && readFileSync(runtime.cliPath, 'utf8').includes('overlay-agent-host private --state-dir'))
    } catch {
      this.supported = false
    }
    return this.supported
  }

  /** Local MCP servers need a bundled Agent Host that runs them (the release after 0.7.0). */
  supportsLocalMcp(): boolean {
    return this.hostHas(LOCAL_MCP_FEATURE)
  }

  /** Questions need a bundled Agent Host that can ask them and check the answers. They use the paged send. */
  supportsQuestions(): boolean {
    return this.supportsPages() && this.hostHas(QUESTIONS_FEATURE)
  }

  /** Pages, sends without history and activity need a bundled Agent Host with protocol 2 (0.10.0 and later). */
  supportsPages(): boolean {
    return this.hostHas(THREAD_PAGES_FEATURE)
  }

  /** Undoing a turn's file changes needs a bundled Agent Host that keeps checkpoints. */
  supportsUndo(): boolean {
    return this.supportsPages() && this.hostHas(THREAD_UNDO_FEATURE)
  }

  /** Images with a message, and the Memory switch. */
  supportsComposer(): boolean {
    return this.supportsPages() && this.hostHas(THREAD_FILES_FEATURE)
  }

  /** Moving a cloud thread to this computer: `create` with `continues`. */
  supportsMoves(): boolean {
    return this.supportsPages() && this.hostHas(THREAD_MOVES_FEATURE)
  }

  /** Deleting, retrying and branching a turn, and changing the folder after the first message. */
  supportsTurnActions(): boolean {
    return this.supportsPages() && this.hostHas(THREAD_TURN_ACTIONS_FEATURE)
  }

  /** Read from the bundled file, because the page asks before the host starts. */
  private hostHas(feature: string): boolean {
    const known = this.features.get(feature)
    if (known !== undefined) return known
    const runtime = this.isSupported() ? resolveEmbeddedHostRuntime({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    }) : null
    let supported = false
    try {
      supported = Boolean(runtime && readFileSync(runtime.cliPath, 'utf8').includes(feature))
    } catch {
      /* Not there to read. */
    }
    this.features.set(feature, supported)
    return supported
  }

  private localMcpStore(): LocalMcpStore {
    this.mcpStore ??= new LocalMcpStore(join(this.stateDirectory(), 'local-mcp-servers.json'), {
      get: (key) => safeStorageService.getSecureValue(key),
      set: (key, value) => safeStorageService.storeSecureValue(key, value),
      delete: (key) => { safeStorageService.deleteSecureValue(key) }
    })
    return this.mcpStore
  }

  private stateDirectory(): string {
    return join(app.getPath('userData'), 'private-threads')
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    const runtime = resolveEmbeddedHostRuntime({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    })
    if (!runtime) {
      return Promise.reject(new Error(app.isPackaged
        ? 'This copy of Overlay is missing the part that runs threads on this computer. Reinstall Overlay.'
        : 'The agent host bundle is not built. Run `npm run build:agent-host`.'))
    }
    const stateDirectory = this.stateDirectory()
    mkdirSync(stateDirectory, { recursive: true, mode: 0o700 })
    const child = spawn(runtime.nodePath, [runtime.cliPath, 'private', '--state-dir', stateDirectory], {
      env: createLocalHelperEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true
    })
    this.child = child
    child.stdout?.resume()
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text && !text.includes('ExperimentalWarning')) console.warn('[PrivateThreads]', text.slice(0, 2_000))
    })
    this.ready = new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error('Private threads did not start in time.')), START_TIMEOUT_MS)
      child.on('message', (message: HostMessage) => {
        if (message?.type === 'ready') {
          clearTimeout(timer)
          // Stop before the first request, so a host this app doesn't understand can't change a thread.
          if ((message.protocolVersion ?? 1) > MAX_PROTOCOL_VERSION || this.supportsPages() !== (message.features ?? []).includes(THREAD_PAGES_FEATURE)) {
            rejectReady(new Error('This version of Overlay and its Agent Host don’t match. Update or reinstall Overlay. Your threads were not changed.'))
            return
          }
          this.modelSources = Array.isArray(message.modelSources) ? message.modelSources : ['key']
          resolveReady()
        }
        else this.receive(message, child)
      })
      child.once('exit', () => { clearTimeout(timer); rejectReady(new Error('Private threads stopped unexpectedly.')) })
      child.once('error', (error) => { clearTimeout(timer); rejectReady(error) })
    })
    child.once('exit', () => {
      if (this.child !== child) return
      this.child = null
      this.ready = null
      this.renewals.endAll()
      chromeLocal?.reset()
      for (const [id, pending] of this.pending) {
        pending.reject(new Error('Private threads stopped. Try again.'))
        this.pending.delete(id)
      }
    })
    this.ready.catch(() => {
      if (this.child === child) { stopHostProcess(child, 'SIGTERM'); this.child = null; this.ready = null }
    })
    return this.ready
  }

  private receive(message: HostMessage, child: ChildProcess): void {
    if (message?.type === 'response') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.ok) pending.resolve(message.result)
      else pending.reject(new Error(message.error))
    } else if (message?.type === 'renew') {
      void this.renewals.renew(message.id, message.turnId, message.kind).then((answer) => {
        // Only to the host that asked, and not once it has been told to stop.
        if (answer && this.child === child && child.connected) child.send({ type: 'renewed', id: message.id, ...answer })
      })
    } else if (message?.type === 'cancelRenew') {
      this.renewals.cancel(message.id)
    } else if (message?.type === 'event') {
      const { event } = message
      if (event.kind === 'turn' && event.state !== 'running') {
        this.renewals.end(event.turnId)
        chromeLocal?.end(event.turnId)
      }
      if (event.kind === 'chunk') emitDesktopEvent('localThreads.chunk', { threadId: event.threadId, turnId: event.turnId, chunk: event.chunk })
      else if (event.kind === 'turn') emitDesktopEvent('localThreads.turn', {
        threadId: event.threadId, turnId: event.turnId, state: event.state, ...(event.error ? { error: event.error } : {})
      })
      else if (event.kind === 'threads') emitDesktopEvent('localThreads.threads', {
        ...event.owner, ...(event.deletedThreadId ? { deletedThreadId: event.deletedThreadId } : {})
      })
    }
  }

  private async request<T>(request: Record<string, unknown>): Promise<T> {
    await this.start()
    const child = this.child
    if (!child?.connected) throw new Error('Private threads are not running. Try again.')
    const id = this.nextId++
    return await new Promise<T>((resolvePromise, reject) => {
      this.pending.set(id, { resolve: value => resolvePromise(value as T), reject })
      child.send({ type: 'request', id, request }, (error) => {
        if (!error) return
        this.pending.delete(id)
        reject(error)
      })
    })
  }

  async list({ owner, page }: Input<'localThreads.list'>): Promise<Results['localThreads.list']> {
    const read = (after?: string) => this.request<Results['localThreads.list']>({ method: 'list', owner, ...(after ? { after } : {}) })
    if (page) this.requirePages()
    return page || !this.supportsPages() ? await read(page?.after) : await wholeList(read)
  }

  async get({ owner, threadId, page }: Input<'localThreads.get'>): Promise<Results['localThreads.get']> {
    const read = (named?: object) => this.request<Results['localThreads.get']>({
      method: 'get', owner, threadId, ...(named && Object.keys(named).length ? { page: named } : {})
    })
    if (page) this.requirePages()
    if (page || !this.supportsPages()) return await read(page)
    // A page that doesn't know about pieces needs every message complete.
    return await wholeThread(named => this.request({
      method: 'get', owner, threadId, whole: true, ...(named ? { page: named } : {})
    }))
  }

  async activity(input: Input<'localThreads.activity'>): Promise<Results['localThreads.activity']> {
    this.requirePages()
    return await this.request({ method: 'activity', ...input })
  }

  async edits(input: Input<'localThreads.edits'>): Promise<Results['localThreads.edits']> {
    this.requirePages()
    return await this.request({ method: 'edits', ...input })
  }

  async pieces(input: Input<'localThreads.pieces'>): Promise<Results['localThreads.pieces']> {
    this.requirePages()
    return await this.request({ method: 'pieces', ...input })
  }

  async part(input: Input<'localThreads.part'>): Promise<Results['localThreads.part']> {
    this.requirePages()
    return await this.request({ method: 'part', ...input })
  }

  async search(input: Input<'localThreads.search'>): Promise<Results['localThreads.search']> {
    this.requirePages()
    return await this.request({ method: 'search', ...input })
  }

  async checkpoint(input: Input<'localThreads.checkpoint'>): Promise<Results['localThreads.checkpoint']> {
    this.requireUndo()
    return await this.request({ method: 'checkpoint', ...input })
  }

  async undo(input: Input<'localThreads.undo'>): Promise<Results['localThreads.undo']> {
    this.requireUndo()
    return await this.request({ method: 'undo', ...input })
  }

  private requireUndo(): void {
    if (!this.supportsUndo()) throw new Error('Update Overlay to undo changes. Nothing was changed.')
  }

  private requirePages(): void {
    if (!this.supportsPages()) throw new Error('Update Overlay to open this thread. Nothing was changed.')
  }

  async create(input: Input<'localThreads.create'>) {
    const folder = input.folder ? resolve(input.folder) : null
    if (folder && !folderAllowed(folder)) {
      throw new Error('Choose this folder on this computer first.')
    }
    let continues: { conversationId: string; earlier: string } | undefined
    let title = 'New thread'
    if (input.continues) {
      if (!this.supportsMoves()) throw new Error('Update Overlay to move a thread to this computer. Nothing was changed.')
      const chatId = input.continues.startsWith(LOCAL_IMPORT_PREFIX) ? input.continues.slice(LOCAL_IMPORT_PREFIX.length) : null
      const exported = chatId ? /^(?:chatgpt|claude|gemini):(.+)$/.exec(chatId)?.[1] : undefined
      const imported = chatId && !exported ? await localChatsService.earlier(input.owner, chatId) : null
      // Read with this app's own session, so the words come from Overlay and the person's own thread, never the page.
      const earlier = imported ?? await requestEarlierThread({ workspaceId: input.owner.workspaceId, conversationId: exported ?? input.continues }, accessServer)
      // A chat imported on this computer has no agent yet.
      if (!imported && 'agentId' in earlier && earlier.agentId !== input.agentId) throw new Error('This thread belongs to another agent. Nothing was changed.')
      continues = { conversationId: input.continues, earlier: earlier.text }
      title = earlier.title.trim().slice(0, 200) || title
    }
    return await this.request<Results['localThreads.create']>({
      method: 'create', owner: input.owner, threadId: input.threadId, agentId: input.agentId,
      title, folder, model: null, ...(continues ? { continues } : {})
    })
  }

  async send(input: Input<'localThreads.send'>) {
    if ('input' in input) this.requirePages()
    if ('input' in input && 'message' in input.input && input.input.message.files?.length && !this.supportsComposer()) {
      throw new Error('Update Overlay to send images in this thread. Nothing was sent.')
    }
    const memory = input.memory === false ? { memory: false as const } : {}
    const { stops } = this
    const { thread } = await this.request<Results['localThreads.get']>({ method: 'get', owner: input.owner, threadId: input.threadId })
    const roots = [thread.folder ?? ensureLocalComputerWorkFolder()]
    // Neither needs the other, so the reply doesn't wait for one and then the other.
    const turn = { ...input.owner, agentId: thread.agentId }
    const [model, tools] = await Promise.all([
      this.turnModel(input.model, turn),
      // Without one (signed out, offline, older server) the turn runs with this computer's tools only.
      requestAccess('tools', turn, accessServer, memory).catch(() => null)
    ])
    const overlay = tools ? { url: `${getWebShellOrigin()}/api/mcp`, ...this.tokenFor(tools) } : null
    const { localMcp: mayUseLocalMcp, chromeBrowser, ...agent } = input.agent
    // Only when the agent's grant includes MCP servers; their environment values leave the keychain for this turn only.
    const localMcp = mayUseLocalMcp && this.supportsLocalMcp() ? await withLoginPath(this.localMcpStore().launches()) : []
    if (stops !== this.stops) throw new Error('Sign in to Overlay first.')
    const kinds = new Set<AccessKind>([...(input.model.provider === 'overlay' ? ['model' as const] : []), ...(tools ? ['tools' as const] : [])])
    this.renewals.start(input.turnId, { ...turn, kinds, ...(tools?.tier ? { tier: tools.tier } : {}), ...memory })
    const browser = chromeBrowser && localMcp.length < 20
      ? chromeLocal?.launch(input.owner, input.threadId, input.turnId, agent.name) : null
    if (browser) {
      localMcp.unshift(browser)
      const note = 'Use OverlayChrome__chrome_browser for the person’s signed-in Chrome. Never bypass a refusal with other tools.'
      const instructions = [note, agent.instructions].filter(Boolean).join('\n')
      if (instructions.length <= 50000) agent.instructions = instructions
    }
    return await this.request<Results['localThreads.send']>({
      method: 'send', owner: input.owner, threadId: input.threadId, turnId: input.turnId,
      ...(hasPages(input) ? { input: input.input } : this.supportsPages() ? { input: legacyInput(input.messages) } : { messages: input.messages }),
      model, agent,
      roots, approvalMode: input.approvalMode, ...(overlay ? { overlay } : {}),
      ...(localMcp.length ? { localMcp } : {}),
      ...(input.questions && this.supportsQuestions() ? { questions: true } : {})
    }).catch((error: unknown) => {
      chromeLocal?.end(input.turnId)
      this.renewals.end(input.turnId)
      throw error
    })
  }

  /** Hosts before 0.10.0 don't renew tokens and take no expiry. */
  private tokenFor({ token, expiresAt }: Access): { token: string; expiresAt?: number } {
    return this.supportsPages() ? { token, expiresAt } : { token }
  }

  /** What the host needs to call the chosen model for this one turn; read here, never from the page. */
  private async turnModel(
    model: Input<'localThreads.send'>['model'],
    turn: { userId: string; workspaceId: string; agentId: string }
  ): Promise<Record<string, unknown>> {
    const { provider, modelId } = model
    if (provider === 'overlay') {
      await this.requireModelRelay()
      const access = await requestAccess('model', turn, accessServer)
      const { model: listed } = access
      const relay = { url: `${getWebShellOrigin()}/api/private-threads/model`, ...this.tokenFor(access) }
      // Hosts before 0.10.0 take no context window.
      const contextWindow = this.supportsPages() && listed?.id === modelId ? { contextWindow: listed.contextWindow } : {}
      return { provider, modelId, relay, ...contextWindow }
    }
    const apiKey = readKey(provider)
    if (!apiKey) throw new Error('Add a key for this model provider in Settings → Desktop first.')
    return { provider, modelId, apiKey }
  }

  private async requireModelRelay(): Promise<void> {
    await this.start()
    if (!this.modelSources.includes('overlay')) throw new Error('Update Overlay to use this model in threads on this computer.')
  }

  stop(input: Input<'localThreads.stop'>) {
    return this.request<Results['localThreads.stop']>({ method: 'stop', owner: input.owner, threadId: input.threadId })
  }

  async update(input: Input<'localThreads.update'>) {
    const folder = input.folder ? resolve(input.folder) : input.folder
    if (folder && !folderAllowed(folder)) throw new Error('Choose this folder on this computer first.')
    return await this.request<Results['localThreads.update']>({
      method: 'update', owner: input.owner, threadId: input.threadId,
      ...(input.title ? { title: input.title } : {}),
      ...(folder !== undefined ? { folder } : {})
    })
  }

  async delete(input: Input<'localThreads.delete'>) {
    const deleted = await this.request<Results['localThreads.delete']>({ method: 'delete', owner: input.owner, threadId: input.threadId })
    await localChatsService.forgetUnused(input.owner, () => this.continuedFrom(input.owner)).catch(() => undefined)
    return deleted
  }

  /** What this person's threads here continue, such as an imported chat. */
  async continuedFrom(owner: Input<'localThreads.list'>['owner']): Promise<Set<string>> {
    const { threads } = await this.list({ owner })
    return new Set(threads.flatMap(thread => thread.continues ?? []))
  }

  async deleteTurn(input: Input<'localThreads.deleteTurn'>): Promise<Results['localThreads.deleteTurn']> {
    this.requireTurnActions()
    return await this.request({ method: 'deleteTurn', ...input })
  }

  async branch(input: Input<'localThreads.branch'>): Promise<Results['localThreads.branch']> {
    this.requireTurnActions()
    return await this.request({ method: 'branch', ...input })
  }

  private requireTurnActions(): void {
    if (!this.supportsTurnActions()) throw new Error('Update Overlay to do this. Nothing was changed.')
  }

  keys(): LocalModelKeys {
    return Object.fromEntries(localModelProviders.map(provider => [provider, Boolean(readKey(provider))])) as LocalModelKeys
  }

  async setKey(input: Input<'localThreads.setKey'>): Promise<LocalModelKeys> {
    if (input.apiKey === null) {
      safeStorageService.deleteSecureValue(`${KEY_PREFIX}${input.provider}`)
      return this.keys()
    }
    // A key is stored only once its provider accepts it.
    await this.request({ method: 'models', provider: input.provider, apiKey: input.apiKey })
    if (!safeStorageService.storeSecureValue(`${KEY_PREFIX}${input.provider}`, input.apiKey)) {
      throw new Error('The system keychain could not store this key.')
    }
    return this.keys()
  }

  async models(input: Input<'localThreads.models'>): Promise<Results['localThreads.models']> {
    const { provider } = input
    const apiKey = readKey(provider)
    if (!apiKey) return { models: [] }
    return await this.request<Results['localThreads.models']>({ method: 'models', provider, apiKey })
  }

  mcpImportedItemIds(): string[] {
    return this.localMcpStore().importedItemIds()
  }

  mcpList(): Results['localMcp.list'] {
    return { servers: this.localMcpStore().list() }
  }

  /** Adds or updates a local MCP server; a running copy with the old settings is stopped. */
  async mcpSave(input: LocalMcpInput): Promise<{ id: string; created: boolean }> {
    const saved = this.localMcpStore().save(input)
    if (!saved.created) await this.stopLocalMcp(saved.id)
    return saved
  }

  async mcpRemove(input: Input<'localMcp.remove'>): Promise<Results['localMcp.remove']> {
    if (this.localMcpStore().remove(input.id)) await this.stopLocalMcp(input.id)
    return this.mcpList()
  }

  async mcpCheck(input: Input<'localMcp.check'>): Promise<Results['localMcp.check']> {
    const server = this.localMcpStore().launch(input.id)
    if (!server) throw new Error('This server is no longer on this computer.')
    const [launch] = await withLoginPath([server])
    return await this.request<Results['localMcp.check']>({ method: 'mcpCheck', server: launch })
  }

  private async stopLocalMcp(id: string): Promise<void> {
    if (!this.child?.connected) return
    await this.request({ method: 'mcpStop', serverId: id }).catch(() => undefined)
  }

  /** Signing out or quitting stops private runs; their transcripts are kept up to the last step. */
  stopAll(): void {
    chromeLocal?.reset()
    this.stops++
    this.renewals.endAll()
    const child = this.child
    if (!child) return
    this.child = null
    this.ready = null
    if (child.connected) child.disconnect()
    setTimeout(() => { if (child.exitCode === null) stopHostProcess(child, 'SIGTERM') }, 3_000).unref()
  }
}

/** Servers start with the login shell's PATH (where `npx` and `uvx` live) unless they set their own. */
async function withLoginPath(servers: LocalMcpLaunch[]): Promise<LocalMcpLaunch[]> {
  if (!servers.length) return servers
  const path = await loginShellPath()
  return path ? servers.map((server) => ({ ...server, env: { PATH: path, ...server.env } })) : servers
}

function readKey(provider: LocalModelProvider): string | null {
  return safeStorageService.getSecureValue(`${KEY_PREFIX}${provider}`)
}

/**
 * Folders the person chose in the system folder dialog, the work folder and the
 * folders already approved for this computer. A page cannot name any other folder.
 */
const chosenFoldersPath = () => join(app.getPath('userData'), 'private-threads', 'folders.json')

export function rememberChosenFolder(path: string): void {
  try {
    const folders = chosenFolders()
    if (folders.includes(path)) return
    mkdirSync(join(app.getPath('userData'), 'private-threads'), { recursive: true, mode: 0o700 })
    writeFileSync(chosenFoldersPath(), `${JSON.stringify([path, ...folders].slice(0, 200))}\n`, { mode: 0o600 })
  } catch {
    /* A folder that is not remembered can be chosen again. */
  }
}

function chosenFolders(): string[] {
  try {
    const value = JSON.parse(readFileSync(chosenFoldersPath(), 'utf8')) as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function approvedHostFolders(): string[] | 'all' {
  try {
    const path = join(app.getPath('userData'), 'agent-host', 'connection.json')
    if (!existsSync(path)) return []
    const grant = (JSON.parse(readFileSync(path, 'utf8')) as { filesystemGrant?: { mode?: string; roots?: unknown } }).filesystemGrant
    if (grant?.mode === 'all_user_files') return 'all'
    return Array.isArray(grant?.roots) ? grant.roots.filter((root): root is string => typeof root === 'string') : []
  } catch {
    return []
  }
}

export function folderAllowed(folder: string): boolean {
  const within = (root: string) => folder === root || folder.startsWith(`${root.endsWith(sep) ? root : root + sep}`)
  const approved = approvedHostFolders()
  if (approved === 'all') return within(homedir())
  return [join(homedir(), 'Overlay Files'), ...chosenFolders(), ...approved].some(within)
}

export const privateThreadsService = new PrivateThreadsService()
