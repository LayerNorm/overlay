import 'server-only'

import { isBrowserDebugAction, isComputerUiWindowAction } from '@layernorm/overlay-agent-bridge-protocol'
import type { ComputerFileRead, LocalDriverCommand, LocalExecResult, LocalListFilesResult, LocalReadFileResult, LocalToolRequest } from '@layernorm/overlay-agent-bridge-protocol'
import type {
  SandboxCapabilities,
  SandboxCommandHandle,
  SandboxCommandRequest,
  SandboxFileEntry,
  SandboxInstance,
} from '@overlay/sandbox-runtime'
import { LocalComputerError, type LocalComputer, type LocalComputerService } from './LocalComputerService'

const READ_MAX_BYTES = 512 * 1024
const DRIVER_ACTION_TIMEOUT_MS = 45_000

function unsupported(operation: string): never {
  throw new Error(`${operation} is not available on a local computer`)
}

function quote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

/**
 * The user's Mac presented through the sandbox interface the Computer tools
 * already use, so every tool runs unchanged. Desktop commands go straight to
 * the host's native driver instead of the cloud machine's Python driver.
 */
export class LocalHostSandboxInstance implements SandboxInstance {
  readonly provider = 'local' as unknown as SandboxInstance['provider']
  readonly reference: string
  readonly name: string
  readonly capabilities: SandboxCapabilities

  constructor(
    readonly computer: LocalComputer,
    private readonly service: Pick<LocalComputerService, 'execute'>,
    private readonly actor: { userId: string; agentId?: string; toolName: string },
  ) {
    this.reference = computer.environmentId
    this.name = computer.name
    const features = new Set(computer.capability.features)
    this.capabilities = {
      commandStreaming: false, files: features.has('files'), environmentVariables: false, ports: false, snapshots: false,
      persistence: true, networkPolicy: false, networkPolicyUpdates: false, credentialBrokering: false, hardTimeout: true,
      idleStop: false, usage: false, desktop: features.has('screenshot') || features.has('input') || features.has('browser'),
    }
  }

  get homeDirectory(): string { return this.computer.capability.homeDirectory }

  private send(request: LocalToolRequest, actionTimeoutMs: number) {
    return this.service.execute({
      computer: this.computer, userId: this.actor.userId, ...(this.actor.agentId ? { agentId: this.actor.agentId } : {}),
      toolName: this.actor.toolName, request, actionTimeoutMs,
    })
  }

  /** A desktop or terminal command on the Mac's native driver. */
  async driver(command: LocalDriverCommand, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    // An older host would ignore `interactive`, and a command name it doesn't know would break its request loop.
    if ((command === 'terminal_write' || (command === 'terminal_start' && args.interactive === true))
      && !this.computer.capability.features.includes('terminal_input')) {
      throw new LocalComputerError('terminal_input_unsupported',
        `${this.name} can't type into commands yet. Ask the user to update Overlay Desktop on it. Commands that need no input still work.`)
    }
    if (command === 'browser') this.assertBrowserAction(args.action)
    if (command === 'ui' && !this.computer.capability.features.includes('desktop_ui')) {
      throw new LocalComputerError('desktop_ui_unsupported',
        `${this.name} can't use apps through their accessibility tree yet. Ask the user to update Overlay Desktop on it. Until then, use computer_screenshot and computer_input.`)
    }
    if (command === 'ui' && isComputerUiWindowAction(args.action) && !this.computer.capability.features.includes('desktop_ui_window')) {
      throw new LocalComputerError('desktop_ui_window_unsupported',
        `${this.name} can't take pictures of one window or click in it yet. Ask the user to update Overlay Desktop on it. Other computer_ui actions still work.`)
    }
    return await this.send({ kind: 'driver', command, args }, DRIVER_ACTION_TIMEOUT_MS)
  }

  /** Throws before anything is sent when this computer's host is too old for a browser action. */
  assertBrowserAction(action: unknown): void {
    if (!isBrowserDebugAction(action) || this.computer.capability.features.includes('browser_debug')) return
    throw new LocalComputerError('browser_debug_unsupported',
      `${this.name} can't show the console or network requests, or resize the page, yet. Ask the user to update Overlay Desktop on it. Other browser actions still work.`)
  }

  async status() { return 'running' as const }
  async workingDirectory() { return this.computer.capability.homeDirectory }
  async resume() {}
  async stop() {}
  async delete() { unsupported('delete') }

  /**
   * Runs a command. Without `maxOutputChars` the host returns the first 256 KB of each stream, which is what code that
   * reads the output needs. Only hosts that can shorten output are sent it: an older one rejects the new field.
   */
  async exec(input: { command: string; cwd?: string; timeoutMs: number; maxOutputChars?: number }): Promise<LocalExecResult> {
    const { command, cwd, maxOutputChars } = input
    const timeoutMs = Math.min(Math.max(input.timeoutMs, 1_000), 300_000)
    return await this.send({
      kind: 'exec', command, ...(cwd ? { cwd } : {}), timeoutMs,
      ...(maxOutputChars && this.computer.capability.features.includes('exec_output') ? { maxOutputChars } : {}),
    }, timeoutMs) as unknown as LocalExecResult
  }

  async runCommand(request: SandboxCommandRequest): Promise<SandboxCommandHandle> {
    // Gateway credentials minted for cloud machines are not forwarded to the user's own computer.
    const command = [request.command, ...(request.args ?? []).map(quote)].join(' ')
    const result = await this.exec({ command, cwd: request.cwd, timeoutMs: request.timeoutMs })
    return {
      id: `local-${result.startedAt}`,
      async *events() {},
      wait: async () => ({ commandId: `local-${result.startedAt}`, stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode, startedAt: result.startedAt, endedAt: result.endedAt, truncated: result.truncated }),
      cancel: async () => {},
    }
  }

  async writeFiles(files: Array<{ path: string; contents: Uint8Array }>): Promise<void> {
    for (const file of files) {
      await this.send({ kind: 'write_file', path: file.path, contentsBase64: Buffer.from(file.contents).toString('base64') }, 30_000)
    }
  }

  /** The start of a file and its full size. The bytes are the whole file only when the two sizes match. */
  async readFilePart(path: string): Promise<ComputerFileRead | null> {
    const result = await this.send({ kind: 'read_file', path, maxBytes: READ_MAX_BYTES }, 30_000) as unknown as LocalReadFileResult
    return result.found ? { bytes: new Uint8Array(Buffer.from(result.contentsBase64, 'base64')), totalBytes: result.bytes } : null
  }

  /** A whole file. A larger one throws, so a caller can never mistake part of a file for all of it. */
  async readFile(path: string): Promise<Uint8Array | null> {
    const file = await this.readFilePart(path)
    if (file && file.bytes.length !== file.totalBytes) {
      throw new LocalComputerError('file_too_large', `${path} is too large to read whole from this computer.`)
    }
    return file?.bytes ?? null
  }

  /** Saves a file only if it still has the revision that was read. */
  async replaceFile(input: { path: string; contents: Uint8Array; expectedRevision: string }): Promise<void> {
    if (!this.computer.capability.features.includes('file_replace')) {
      throw new LocalComputerError('edit_unsupported',
        `${this.name} can't save edits yet, so nothing was changed. Ask the user to update Overlay Desktop on it.`)
    }
    await this.send({
      kind: 'replace_file', path: input.path, contentsBase64: Buffer.from(input.contents).toString('base64'),
      expectedRevision: input.expectedRevision,
    }, 30_000)
  }

  async listFiles(path: string): Promise<SandboxFileEntry[]> {
    const result = await this.send({ kind: 'list_files', path }, 30_000) as unknown as LocalListFilesResult
    return result.entries
  }

  async updateEnvironment() { unsupported('updateEnvironment') }
  async updateNetworkPolicy() { unsupported('updateNetworkPolicy') }
  async port(): Promise<never> { unsupported('port') }
  async snapshot(): Promise<never> { unsupported('snapshot') }
  async usage() { return {} }
  rawProviderDiagnosticHandle() { return null }
}

export function isLocalHostSandboxInstance(instance: unknown): instance is LocalHostSandboxInstance {
  return instance instanceof LocalHostSandboxInstance
}
