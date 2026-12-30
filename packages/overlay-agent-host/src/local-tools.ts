import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  LOCAL_TOOLS_VERSION,
  MAX_LOCAL_TOOL_RESULT_BYTES,
  OVERLAY_AGENT_PROTOCOL_VERSION,
  localToolResultSchema,
  type FilesystemGrant,
  type LocalToolCall,
  type LocalToolFeature,
  type LocalToolOutcome,
  type LocalToolPollResponse,
  type LocalToolResult,
  type LocalToolsCapability,
} from '@layernorm/overlay-agent-bridge-protocol'
import { LocalBrowser } from './local-tools-browser.js'
import { LocalToolFailure } from './local-tools-errors.js'
import { listLocalFiles, readLocalFile, replaceLocalFile, runLocalExec, writeLocalFile } from './local-tools-exec.js'
import { isCommandOutputLog, keepCommandLogsPruned, localCommandOutputDirectory } from './local-tools-output.js'
import { SharedDesktopUi, type AgentDesktopPaths, type LocalDesktopUi, type MacWindows } from './local-tools-desktop-ui.js'
import { macDesktopCapabilities, macInput, macScreenshot } from './local-tools-macos.js'
import { LocalTerminals, localTerminalsRoot } from './local-tools-terminal.js'
import { resolveLocalToolPath } from './local-tools-paths.js'
import { agentCommandEnvironment, searchTools, type SearchTools } from './search-tools.js'
import { ripgrepBinary, searchLocalFiles, type LocalSearchInput, type LocalSearchResult } from './local-tools-search.js'
import { checkLocalFiles, type DiagnosticsResult } from './local-tools-diagnostics.js'
import { AGENT_COMMAND_ENVIRONMENT } from '@layernorm/overlay-agent-bridge-protocol'
import type { StructuredLogger } from './logger.js'
import { nextReconnectDelay } from './transport.js'

const run = promisify(execFile)
const MAX_CONCURRENT_CALLS = 4
/** A refused path asks Overlay for the current folders at most this often. */
const GRANT_REFRESH_INTERVAL_MS = 30_000

export type LocalToolsOptions = {
  stateDirectory: string
  /** Read on every call so a changed folder approval applies immediately. */
  grant: () => FilesystemGrant
  /** Asks Overlay for the folders approved now. A folder the person just added works without waiting for renewal. */
  refreshGrant?: () => Promise<void>
  platform?: NodeJS.Platform
  browser?: LocalBrowser
  /** Where the full logs of shortened commands are saved. A private thread has its own, deleted with it. */
  outputDirectory?: string
  /** The agent-desktop binary for `computer_ui`; found beside the host or in its package when left out. Tests pass a fake. */
  agentDesktop?: AgentDesktopPaths | null
  /** Tests replace pictures of a window and clicks in it. */
  macWindows?: MacWindows
  /** `computer_ui` shared by several executors, which leave it running. Refs and window pictures then outlive one of them. */
  desktopUi?: SharedDesktopUi
  /**
   * Downloads the pinned rg and fd into the state folder and adds them to the end of PATH for agent commands
   * (`search-tools.ts`). The host's own commands turn it on; tests leave it off so they never download.
   */
  searchTools?: boolean
}

/** Executes Overlay tool calls on this machine. It needs no ACP adapter or third-party harness. */
export class LocalToolExecutor {
  private readonly platform: NodeJS.Platform
  readonly terminals: LocalTerminals
  private readonly outputDirectory: string
  private readonly browser: LocalBrowser

  private lastGrantRefresh = 0
  private ownDesktopUi?: SharedDesktopUi

  constructor(private readonly options: LocalToolsOptions) {
    this.platform = options.platform ?? process.platform
    this.outputDirectory = options.outputDirectory ?? localCommandOutputDirectory(options.stateDirectory)
    this.terminals = new LocalTerminals(localTerminalsRoot(options.stateDirectory), () => this.commandEnvironment())
    this.browser = options.browser ?? new LocalBrowser(join(options.stateDirectory, 'local-tools', 'browser-profile'))
  }

  async capability(): Promise<LocalToolsCapability> {
    const features: LocalToolFeature[] = ['exec', 'files', 'terminal', 'file_replace', 'exec_output']
    if (this.platform !== 'win32') features.push('terminal_input')
    if (this.platform === 'darwin') features.push('screenshot', 'input')
    if (await this.ui()) features.push('desktop_ui', 'desktop_ui_window')
    if (await LocalBrowser.findBinary()) features.push('browser', 'browser_debug')
    return {
      version: LOCAL_TOOLS_VERSION,
      os: this.platform === 'darwin' || this.platform === 'win32' ? this.platform : 'linux',
      features,
      homeDirectory: homedir(),
    }
  }

  async execute(call: LocalToolCall, signal?: AbortSignal): Promise<LocalToolOutcome> {
    try {
      const result = await this.dispatchWithCurrentGrant(call, signal)
      const size = Buffer.byteLength(JSON.stringify(result))
      if (size > MAX_LOCAL_TOOL_RESULT_BYTES) {
        return failure(new LocalToolFailure('result_too_large', 'The result is too large to send back. Read a smaller part, for example with a byte limit or a narrower command.'))
      }
      return { ok: true, result }
    } catch (error) {
      return failure(error)
    }
  }

  /** A path outside the approved folders may be a folder approved a moment ago: fetch the grant once and try again. */
  private async dispatchWithCurrentGrant(call: LocalToolCall, signal?: AbortSignal): Promise<Record<string, unknown>> {
    try {
      return await this.dispatch(call, signal)
    } catch (error) {
      const refresh = this.options.refreshGrant
      if (!refresh || !(error instanceof LocalToolFailure) || error.code !== 'outside_approved_folders'
        || Date.now() - this.lastGrantRefresh < GRANT_REFRESH_INTERVAL_MS) throw error
      this.lastGrantRefresh = Date.now()
      try { await refresh() } catch { throw error }
      return await this.dispatch(call, signal)
    }
  }

  private async dispatch(call: LocalToolCall, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const request = call.request
    const grant = this.options.grant()
    switch (request.kind) {
      case 'exec': return await runLocalExec(grant, request, this.outputDirectory, signal, await this.commandEnvironment())
      case 'read_file': return await readLocalFile(this.readGrant(grant, request.path), request)
      case 'write_file': return await writeLocalFile(grant, request)
      case 'replace_file': return await replaceLocalFile(grant, request)
      case 'list_files': return await listLocalFiles(grant, request)
      case 'driver': return await this.driver(request.command, request.args, grant, signal)
      // Only the Chrome extension serves these; the server never sends one to a machine.
      case 'browser': throw new LocalToolFailure('unsupported', 'This computer does not serve browser requests.')
    }
  }

  /** Every agent command gets `AI_AGENT`, and rg and fd when `searchTools` is on. */
  commandEnvironment(): Promise<NodeJS.ProcessEnv> {
    return this.options.searchTools
      ? agentCommandEnvironment(this.options.stateDirectory)
      : Promise.resolve({ ...process.env, ...AGENT_COMMAND_ENVIRONMENT })
  }

  /** The real path a write to `path` would change, or null when it may not be written. */
  async writablePath(path: string): Promise<string | null> {
    return await resolveLocalToolPath(this.options.grant(), path, 'write').catch(() => null)
  }

  /** Where rg and fd are and their versions, or null when this executor doesn't install them. */
  async searchToolsStatus(): Promise<SearchTools | null> {
    return this.options.searchTools ? await searchTools(this.options.stateDirectory) : null
  }

  /** Read-only search in the approved folders (`local-tools-search.ts`), with the pinned rg when it is installed. */
  async search(input: LocalSearchInput, signal?: AbortSignal): Promise<LocalSearchResult> {
    const tools = this.options.searchTools ? await searchTools(this.options.stateDirectory) : null
    return await searchLocalFiles(this.options.grant(), input, ripgrepBinary(tools?.directory ?? null), signal)
  }

  /** The project's own TypeScript and ESLint for some files (`local-tools-diagnostics.ts`). */
  async check(paths: string[], signal?: AbortSignal): Promise<DiagnosticsResult> {
    return await checkLocalFiles(this.options.grant(), paths, { node: process.execPath, environment: await this.commandEnvironment(), signal })
  }

  /** A saved command log sits outside the approved folders, so reading one by its exact path has its own narrow grant. */
  private readGrant(grant: FilesystemGrant, path: string): FilesystemGrant {
    return isCommandOutputLog(this.outputDirectory, path) ? { mode: 'selected_roots', roots: [this.outputDirectory] } : grant
  }

  private requireMac(): void {
    if (this.platform !== 'darwin') throw new LocalToolFailure('desktop_unsupported', 'Screen control is available on macOS only.')
  }

  /** agent-desktop on a Mac, or null where there is none. */
  private ui(): Promise<LocalDesktopUi | null> {
    if (this.options.desktopUi) return this.options.desktopUi.get()
    this.ownDesktopUi ??= new SharedDesktopUi(this.options.stateDirectory, this.platform, this.options.agentDesktop, this.options.macWindows)
    return this.ownDesktopUi.get()
  }

  private async driver(command: string, args: Record<string, unknown>, grant: FilesystemGrant, signal?: AbortSignal): Promise<Record<string, unknown>> {
    switch (command) {
      case 'capabilities': this.requireMac(); return await macDesktopCapabilities()
      case 'screenshot': this.requireMac(); return await macScreenshot()
      case 'wait': {
        const ms = typeof args.ms === 'number' ? Math.min(Math.max(0, args.ms), 10_000) : 0
        await new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
        return { success: true }
      }
      case 'click': case 'move': case 'drag': case 'type': case 'key': case 'scroll':
        this.requireMac()
        return await macInput(command, args)
      case 'ui': {
        const ui = await this.ui()
        if (!ui) throw new LocalToolFailure('desktop_unsupported', 'Using apps through the accessibility tree is available on macOS only. Use computer_screenshot and computer_input.')
        return await ui.run(args, signal)
      }
      case 'browser_ensure': return await this.browser.ensure()
      case 'browser': return await this.browser.run(args)
      case 'open_url': return await this.openUrl(args.url)
      case 'terminal_start': return await this.terminals.start(grant, args)
      case 'terminal_read': return await this.terminals.read(args)
      case 'terminal_write': return await this.terminals.write(args)
      case 'terminal_cancel': return await this.terminals.cancel(args)
      case 'terminal_list': return await this.terminals.list()
      default: throw new LocalToolFailure('invalid_input', 'Unsupported local tool command.')
    }
  }

  private async openUrl(value: unknown): Promise<Record<string, unknown>> {
    let url: URL
    try { url = new URL(String(value)) } catch (_error) { throw new LocalToolFailure('invalid_input', 'url must be an HTTP or HTTPS URL.') }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new LocalToolFailure('invalid_input', 'url must be an HTTP or HTTPS URL.')
    try {
      await this.browser.run({ action: 'navigate', url: url.toString() })
      return { openedWith: 'browser' }
    } catch (error) {
      if (!(error instanceof LocalToolFailure) || error.code !== 'desktop_unsupported' || this.platform !== 'darwin') throw error
      await run('/usr/bin/open', [url.toString()], { timeout: 15_000 })
      return { openedWith: 'default_browser' }
    }
  }

  /** Removes old command logs until the returned function is called. */
  keepLogsPruned(): () => void {
    return keepCommandLogsPruned(this.options.stateDirectory)
  }

  async shutdown(): Promise<void> {
    await Promise.all([this.terminals.stopAll(), this.browser.stopDebug(), this.ownDesktopUi?.stop()])
  }
}

function failure(error: unknown): LocalToolOutcome {
  if (error instanceof LocalToolFailure) {
    return { ok: false, error: {
      code: error.code.slice(0, 100), message: error.message.slice(0, 2_000),
      ...(error.missing.length ? { missing: error.missing.slice(0, 20) } : {}),
      ...(error.detail ? { detail: error.detail } : {}),
    } }
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'EACCES' || code === 'EPERM') return { ok: false, error: { code: 'permission_denied', message: 'This computer denied access to that path.' } }
  if (code === 'ENOENT') return { ok: false, error: { code: 'not_found', message: 'That path does not exist.' } }
  return { ok: false, error: { code: 'local_tool_failed', message: 'The action failed on this computer.' } }
}

export interface LocalToolClient {
  pollLocalToolCalls(args: { waitMs: number; signal?: AbortSignal }): Promise<Omit<LocalToolPollResponse, 'protocolVersion'>>
  submitLocalToolResult(result: LocalToolResult): Promise<void>
}

/**
 * Long-polls for tool calls and posts results. Calls are at most once: a call
 * past its deadline is reported as expired instead of being started.
 */
export class LocalToolLoop {
  private active = 0
  private readonly running = new Set<Promise<void>>()

  constructor(private readonly client: LocalToolClient, private readonly executor: LocalToolExecutor, private readonly logger?: StructuredLogger) {}

  async run(signal: AbortSignal): Promise<void> {
    let attempt = 0
    const stopPruning = this.executor.keepLogsPruned()
    while (!signal.aborted) {
      try {
        while (this.active >= MAX_CONCURRENT_CALLS && !signal.aborted) await Promise.race(this.running)
        const { calls } = await this.client.pollLocalToolCalls({ waitMs: 20_000, signal })
        attempt = 0
        for (const call of calls) this.start(call, signal)
      } catch (error) {
        if (signal.aborted) break
        const delay = nextReconnectDelay(attempt++)
        this.logger?.warn('local tool poll failed', { error: error instanceof Error ? error.message : String(error), delay })
        await new Promise((resolvePromise) => setTimeout(resolvePromise, delay))
      }
    }
    stopPruning()
    await Promise.allSettled(this.running)
    await this.executor.shutdown()
  }

  private start(call: LocalToolCall, signal: AbortSignal): void {
    this.active++
    const work = (async () => {
      const outcome: LocalToolOutcome = Date.now() > call.deadlineAt
        ? { ok: false, error: { code: 'expired', message: 'The tool call expired before this computer received it.' } }
        : await this.executor.execute(call, AbortSignal.any([signal, AbortSignal.timeout(Math.max(1_000, call.deadlineAt - Date.now()))]))
      const result = localToolResultSchema.parse({ protocolVersion: OVERLAY_AGENT_PROTOCOL_VERSION, callId: call.callId, outcome })
      for (let attempt = 0; attempt < 4; attempt++) {
        try { await this.client.submitLocalToolResult(result); return } catch (error) {
          this.logger?.warn('local tool result upload failed', { callId: call.callId, error: error instanceof Error ? error.message : String(error) })
          await new Promise((resolvePromise) => setTimeout(resolvePromise, nextReconnectDelay(attempt)))
        }
      }
    })().finally(() => { this.active--; this.running.delete(work) })
    this.running.add(work)
  }
}
