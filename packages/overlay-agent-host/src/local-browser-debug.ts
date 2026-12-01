import { MAX_INPUT, joinDebugArguments, sanitizeDebugText, sanitizeDebugUrl } from './browser-debug-sanitize.js'
import { withKeyedLock } from './keyed-lock.js'
import { LocalToolFailure } from './local-tools-errors.js'

/**
 * Console, network and viewport for the Overlay browser on this computer, with the cloud driver's results. Network
 * recording and a changed viewport last only while one connection stays open, so this process holds one per browser
 * profile. It outlives the turn that started it, keeps sanitized entries in memory only, and ends after 10 idle
 * minutes, with the tab or browser, or with the process.
 */
export const BROWSER_DEBUG_IDLE_MS = 10 * 60_000
const NETWORK_LIMIT = 300
const RESULT_LIMIT = 100
const CONSOLE_WAIT_MS = 400

type Params = Record<string, unknown>
export type DebugConnection = {
  call(method: string, params?: Params): Promise<Params>
  close(): void
  onEvent?: (method: string, params: Params) => void
  onClose?: () => void
}
export type DebugTarget = { id: string; webSocketDebuggerUrl?: string }
type Viewport = { width: number; height: number; mobile: boolean }

const record = (value: unknown): Params | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Params : undefined
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const lineOf = (value: unknown): number | undefined => Number.isInteger(value) ? (value as number) + 1 : undefined

function remoteValue(value: unknown): string {
  const remote = record(value)
  if (!remote) return ''
  if ('value' in remote) return typeof remote.value === 'string' ? remote.value : JSON.stringify(remote.value) ?? ''
  return text(remote.unserializableValue) || text(remote.description) || text(remote.type)
}

function firstFrame(details: Params): Params {
  const frames = record(details.stackTrace)?.callFrames
  return Array.isArray(frames) ? record(frames[0]) ?? {} : {}
}

type ConsoleEntry = { at: number; level: string; text: string; url: string; line?: number }

/** The raw entry. It is sanitized only if it is returned, and never stored. */
function consoleEntry(method: string, params: Params): ConsoleEntry | null {
  const at = (value: unknown) => typeof value === 'number' ? value : 0
  if (method === 'Runtime.consoleAPICalled') {
    const kind = text(params.type)
    const frame = firstFrame(params)
    const values = (Array.isArray(params.args) ? params.args : []).slice(0, 20).map(value => remoteValue(value).slice(0, MAX_INPUT + 1))
    const level = kind === 'error' || kind === 'assert' ? 'error' : ['warning', 'debug', 'info'].includes(kind) ? kind : 'log'
    return { at: at(params.timestamp), level, text: joinDebugArguments(values), url: text(frame.url), line: lineOf(frame.lineNumber) }
  }
  if (method === 'Runtime.exceptionThrown') {
    const details = record(params.exceptionDetails)
    if (!details) return null
    return {
      at: at(params.timestamp), level: 'error', text: `${text(details.text)} ${remoteValue(details.exception)}`.trim(),
      url: text(details.url) || text(firstFrame(details).url), line: lineOf(details.lineNumber),
    }
  }
  if (method === 'Log.entryAdded') {
    const entry = record(params.entry)
    if (!entry) return null
    const level = { verbose: 'debug', info: 'info', warning: 'warning', error: 'error' }[text(entry.level)] ?? 'log'
    return { at: at(entry.timestamp), level, text: text(entry.text), url: text(entry.url), line: lineOf(entry.lineNumber) }
  }
  return null
}

/** Chrome replays a page's stored console entries when the two domains are turned on. */
export async function readBrowserConsole(connection: DebugConnection, errorsOnly: boolean, waitMs = CONSOLE_WAIT_MS): Promise<Params> {
  const entries: ConsoleEntry[] = []
  connection.onEvent = (method, params) => {
    const entry = consoleEntry(method, params)
    if (entry && (!errorsOnly || entry.level === 'error')) entries.push(entry)
  }
  await connection.call('Runtime.enable')
  await connection.call('Log.enable')
  await new Promise(resolvePromise => setTimeout(resolvePromise, waitMs))
  connection.onEvent = undefined
  entries.sort((left, right) => left.at - right.at)
  const shown = entries.slice(-RESULT_LIMIT)
  return {
    entries: shown.map(entry => ({
      level: entry.level, text: sanitizeDebugText(entry.text),
      ...(entry.url ? { url: sanitizeDebugUrl(entry.url), ...(entry.line === undefined ? {} : { line: entry.line }) } : {}),
    })),
    omitted: entries.length - shown.length,
  }
}

type NetworkEntry = { method: string; url: string; type: string; status?: number; durationMs?: number; failure?: string }
type StoredRequest = { id: string; started: unknown; entry: NetworkEntry }

/** Method, sanitized address, type, status, time and failure of recent requests. Nothing else is ever kept. */
export class BrowserNetworkLog {
  private readonly stored: StoredRequest[] = []
  private readonly byId = new Map<string, StoredRequest>()
  private dropped = 0

  private static finish(stored: StoredRequest, timestamp: unknown): void {
    if (typeof timestamp === 'number' && typeof stored.started === 'number') {
      stored.entry.durationMs = Math.max(0, Math.trunc((timestamp - stored.started) * 1_000))
    }
  }

  onEvent(method: string, params: Params): void {
    const id = params.requestId
    if (typeof id !== 'string') return
    if (method === 'Network.requestWillBeSent') this.add(id, params)
    else {
      const stored = this.byId.get(id)
      if (stored) BrowserNetworkLog.update(stored, method, params)
    }
  }

  private add(id: string, params: Params): void {
    const request = record(params.request)
    if (!request) return
    const previous = this.byId.get(id)
    const redirect = record(params.redirectResponse)
    if (previous && redirect) {
      if (Number.isInteger(redirect.status)) previous.entry.status = redirect.status as number
      BrowserNetworkLog.finish(previous, params.timestamp)
    }
    const stored: StoredRequest = {
      id, started: params.timestamp,
      entry: { method: text(request.method).slice(0, 20), url: sanitizeDebugUrl(text(request.url)), type: text(params.type).slice(0, 30) },
    }
    this.stored.push(stored)
    this.byId.set(id, stored)
    if (this.stored.length <= NETWORK_LIMIT) return
    const removed = this.stored.shift()!
    this.dropped++
    if (this.byId.get(removed.id) === removed) this.byId.delete(removed.id)
  }

  private static update(stored: StoredRequest, method: string, params: Params): void {
    const { entry } = stored
    if (method === 'Network.responseReceived') {
      const status = record(params.response)?.status
      if (Number.isInteger(status)) entry.status = status as number
      entry.type = text(params.type).slice(0, 30) || entry.type
    } else if (method === 'Network.loadingFinished') {
      BrowserNetworkLog.finish(stored, params.timestamp)
    } else if (method === 'Network.loadingFailed') {
      entry.failure = sanitizeDebugText(text(params.blockedReason) || text(params.errorText) || 'failed').slice(0, 200)
      BrowserNetworkLog.finish(stored, params.timestamp)
    }
  }

  result(errorsOnly: boolean): Params {
    const found = this.stored.filter(({ entry }) => !errorsOnly || entry.failure !== undefined || (entry.status ?? 0) >= 400)
    const shown = found.slice(-RESULT_LIMIT)
    return { requests: shown.map(({ entry }) => ({ ...entry })), omitted: found.length - shown.length, dropped: this.dropped }
  }
}

/** One tab's recording and viewport. Using either in another tab ends both in the first. */
class BrowserDebugSession {
  log?: BrowserNetworkLog
  viewport?: Viewport
  closed = false
  private timer?: ReturnType<typeof setTimeout>

  constructor(
    readonly targetId: string,
    readonly connection: DebugConnection,
    private readonly idleMs: number,
    private readonly onClosed: () => void,
  ) {
    connection.onEvent = (method, params) => this.log?.onEvent(method, params)
    connection.onClose = () => this.close()
    this.touch()
  }

  touch(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.close(), this.idleMs)
    this.timer.unref()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    this.log = undefined
    this.connection.close()
    this.onClosed()
  }
}

/** Shared by everything in this process, because each private turn has its own LocalToolExecutor on one profile. */
const sessions = new Map<string, BrowserDebugSession>()

export class LocalBrowserDebug {
  constructor(
    private readonly profile: string,
    private readonly connect: (url: string) => Promise<DebugConnection>,
    private readonly idleMs = BROWSER_DEBUG_IDLE_MS,
  ) {}

  /** Any browser action keeps the session, so a changed viewport lasts while the agent works. */
  touch(): void { sessions.get(this.profile)?.touch() }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    return withKeyedLock(`browser-debug:${this.profile}`, work)
  }

  private async attach(target: DebugTarget): Promise<{ session: BrowserDebugSession; replacedTab: boolean }> {
    const current = sessions.get(this.profile)
    if (current && current.targetId === target.id) return { session: current, replacedTab: false }
    current?.close()
    const connection = await this.connect(target.webSocketDebuggerUrl!)
    const session: BrowserDebugSession = new BrowserDebugSession(target.id, connection, this.idleMs, () => {
      if (sessions.get(this.profile) === session) sessions.delete(this.profile)
    })
    sessions.set(this.profile, session)
    return { session, replacedTab: current !== undefined }
  }

  network(target: () => Promise<DebugTarget>, errorsOnly: boolean): Promise<Params> {
    return this.locked(async () => {
      const { session, replacedTab } = await this.attach(await target())
      if (session.log) return { recording: 'on', ...session.log.result(errorsOnly) }
      session.log = new BrowserNetworkLog()
      // Never keep bodies in the browser for this connection, and leave out almost all post data.
      await this.callOrClose(session, 'Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 1 })
      return { recording: 'started', ...(replacedTab ? { replacedTab } : {}) }
    })
  }

  viewport(target: () => Promise<DebugTarget>, request: Params): Promise<Params> {
    return this.locked(async () => {
      if (request.reset === true) {
        const current = sessions.get(this.profile)
        if (current?.viewport) {
          await this.callOrClose(current, 'Emulation.clearDeviceMetricsOverride')
          current.viewport = undefined
          if (!current.log) current.close()
        }
        return { success: true, viewport: null }
      }
      const viewport = { width: size(request.width, 'width', 3_840), height: size(request.height, 'height', 2_160), mobile: request.mobile === true }
      const { session, replacedTab } = await this.attach(await target())
      session.viewport = viewport
      await this.callOrClose(session, 'Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 0 })
      return { success: true, viewport, ...(replacedTab ? { replacedTab } : {}) }
    })
  }

  /** A failed call leaves the page in an unknown state. Closing the connection restores it. */
  private async callOrClose(session: BrowserDebugSession, method: string, params?: Params): Promise<void> {
    try { await session.connection.call(method, params) } catch (error) { session.close(); throw error }
  }

  stop(): Promise<void> {
    return this.locked(async () => { sessions.get(this.profile)?.close() })
  }
}

function size(value: unknown, name: string, maximum: number): number {
  if (!Number.isInteger(value) || (value as number) < 240 || (value as number) > maximum) {
    throw new LocalToolFailure('invalid_input', `${name} is outside the supported range.`)
  }
  return value as number
}
