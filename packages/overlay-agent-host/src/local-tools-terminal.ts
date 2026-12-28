import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  COMPUTER_TERMINAL_INPUT_MAX_BYTES,
  COMPUTER_TERMINAL_WAIT_MAX_MS,
  type FilesystemGrant,
} from '@layernorm/overlay-agent-bridge-protocol'
import { withKeyedLock } from './keyed-lock.js'
import { LocalToolFailure } from './local-tools-errors.js'
import { posixShell, shellCommand, stopWindowsTree } from './local-shell.js'
import { resolveLocalWorkingDirectory } from './local-tools-paths.js'
import { groupStartTimes, processIdentity, type ProcessIdentity } from './process-identity.js'

/**
 * Machine-owned terminal sessions with the same ids, limits and result shapes
 * as the cloud Computer driver, so `computer_terminal` behaves identically.
 */
const ID_PATTERN = /^t-[0-9a-f]{12}$/
const LIMIT = 8
const DEFAULT_READ_BYTES = 32 * 1024
const MAX_READ_BYTES = 64 * 1024
const CANCEL_WAIT_MS = 1_000
const READ_POLL_MS = 100
const KEEP_AWAKE_MAX_SECONDS = 12 * 60 * 60
const run = promisify(execFile)

export function localTerminalsRoot(stateDirectory: string): string {
  return join(stateDirectory, 'local-tools', 'terminals')
}

export class LocalTerminals {
  private starting: Promise<unknown> = Promise.resolve()
  /** Windows sessions this process started and that haven't saved their exit code yet. They end with this process. */
  private readonly windowsSessions = new Set<string>()

  /** `environment` gives each started command its environment; stopping and reading sessions needs none. */
  constructor(private readonly root: string, private readonly environment: () => Promise<NodeJS.ProcessEnv> = async () => process.env) {}

  private directory(id: unknown): string {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new LocalToolFailure('invalid_input', 'The terminal session id is invalid.')
    return join(this.root, id)
  }

  private async load(id: unknown): Promise<{ directory: string; pid: number }> {
    const directory = this.directory(id)
    const pid = Number.parseInt(await readFile(join(directory, 'pid'), 'utf8').catch(() => ''), 10)
    if (!Number.isInteger(pid) || pid <= 0) throw new LocalToolFailure('terminal_not_found', 'The terminal session was not found.')
    return { directory, pid }
  }

  /** Windows saves the code directly to this file, so a read can find it empty. It counts once its line is complete. */
  private async exitCode(directory: string): Promise<number | null> {
    const raw = await readFile(join(directory, 'exit'), 'utf8').catch(() => null)
    if (!raw?.endsWith('\n')) return null
    const value = Number.parseInt(raw.trim(), 10)
    if (!Number.isInteger(value)) throw new LocalToolFailure('terminal_driver_failed', 'The terminal session exit status is invalid.')
    return value
  }

  private alive(directory: string, pid: number): boolean {
    // A process number is reused quickly on Windows, so only sessions this process started count.
    if (process.platform === 'win32') return this.windowsSessions.has(directory)
    try { process.kill(-pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
  }

  private async running(directory: string, pid: number): Promise<boolean> {
    return await this.exitCode(directory) === null && this.alive(directory, pid)
  }

  private async ids(): Promise<string[]> {
    return (await readdir(this.root).catch(() => [])).filter((name) => ID_PATTERN.test(name))
  }

  async start(grant: FilesystemGrant, request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const command = request.command
    if (typeof command !== 'string' || !command.trim() || command.length > 100_000 || command.includes('\0')) {
      throw new LocalToolFailure('invalid_input', 'command must contain between 1 and 100000 characters.')
    }
    if (request.cwd !== undefined && typeof request.cwd !== 'string') throw new LocalToolFailure('invalid_input', 'cwd must be a valid path.')
    if (request.interactive !== undefined && typeof request.interactive !== 'boolean') throw new LocalToolFailure('invalid_input', 'interactive must be true or false.')
    const interactive = request.interactive === true
    if (interactive && process.platform === 'win32') throw new LocalToolFailure('terminal_input_unsupported', 'Typing into a command is not supported on Windows.')
    const cwd = await resolveLocalWorkingDirectory(grant, request.cwd as string | undefined)
    // Serialize starts so two calls cannot both pass the eight-session limit.
    const work = this.starting.then(async () => {
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      let running = 0
      for (const id of await this.ids()) {
        try { const session = await this.load(id); if (await this.running(session.directory, session.pid)) running++ } catch (_error) { /* skip */ }
      }
      if (running >= LIMIT) throw new LocalToolFailure('terminal_limit', `This computer already has ${LIMIT} running terminal sessions.`)
      const id = `t-${randomBytes(6).toString('hex')}`
      const directory = join(this.root, id)
      await mkdir(directory, { mode: 0o700 })
      await writeFile(join(directory, 'started_at'), String(Date.now() / 1000), { mode: 0o600 })
      await writeFile(join(directory, 'command'), command, { mode: 0o600 })
      const output = await open(join(directory, 'out.log'), 'a', 0o600)
      const wrapper = `${posixShell()} -l -c "$1"; status=$?; printf "%s\\n" "$status" > "$2/exit.tmp" && mv "$2/exit.tmp" "$2/exit"`
      if (process.platform === 'win32') return await this.startWindows({ id, directory, command, cwd, output })
      let input: Awaited<ReturnType<typeof open>> | undefined
      try {
        if (interactive) {
          // A named pipe, because each call may run in a different process. The command holds both ends, so opening it
          // never blocks and its input never ends between writes.
          await run('mkfifo', ['-m', '600', join(directory, 'stdin')])
          await writeFile(join(directory, 'input_offset'), '0', { mode: 0o600 })
          input = await open(join(directory, 'stdin'), constants.O_RDWR)
        }
        const child = spawn('/bin/sh', ['-c', wrapper, 'overlay-terminal', command, directory], {
          cwd, detached: true, stdio: [input?.fd ?? 'ignore', output.fd, output.fd], env: await this.environment(),
        })
        const pid = await new Promise<number>((resolvePromise, reject) => {
          child.once('error', reject)
          child.once('spawn', () => resolvePromise(child.pid!))
        })
        child.unref()
        await writeFile(join(directory, 'pid'), String(pid), { mode: 0o600 })
        await writeFile(join(directory, 'identity'), JSON.stringify(await processIdentity(pid)), { mode: 0o600 })
        keepAwakeFor(pid)
        return { id, pid, ...(interactive ? { inputOffset: 0 } : {}) }
      } catch (_error) {
        await rm(directory, { recursive: true, force: true })
        throw new LocalToolFailure('terminal_start_failed', 'The terminal command could not be started.')
      } finally { await input?.close(); await output.close() }
    })
    this.starting = work.catch(() => undefined)
    return await work
  }

  /** The host saves the exit code itself on Windows, because the session is its own child and ends with it. */
  private async startWindows({ id, directory, command, cwd, output }: {
    id: string; directory: string; command: string; cwd: string; output: Awaited<ReturnType<typeof open>>
  }): Promise<Record<string, unknown>> {
    try {
      const shell = await shellCommand(command, await this.environment())
      const child = spawn(shell.command, shell.args, {
        cwd, stdio: ['ignore', output.fd, output.fd], env: shell.environment, windowsHide: true,
      })
      const pid = await new Promise<number>((resolvePromise, reject) => {
        child.once('error', reject)
        child.once('spawn', () => resolvePromise(child.pid!))
      })
      this.windowsSessions.add(directory)
      child.once('exit', (code) => {
        void writeFile(join(directory, 'exit'), `${code ?? 1}\n`).catch(() => undefined).finally(() => this.windowsSessions.delete(directory))
      })
      child.unref()
      await writeFile(join(directory, 'pid'), String(pid))
      return { id, pid }
    } catch (_error) {
      await output.close()
      await rm(directory, { recursive: true, force: true })
      throw new LocalToolFailure('terminal_start_failed', 'The terminal command could not be started.')
    } finally { await output.close().catch(() => undefined) }
  }

  async read(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { directory, pid } = await this.load(request.id)
    const offset = integer(request.offset ?? 0, 'offset', 0, Number.MAX_SAFE_INTEGER)
    const maxBytes = Math.min(integer(request.maxBytes ?? DEFAULT_READ_BYTES, 'maxBytes', 1, 2 ** 31 - 1), MAX_READ_BYTES)
    const deadline = Date.now() + integer(request.waitMs ?? 0, 'waitMs', 0, COMPUTER_TERMINAL_WAIT_MAX_MS)
    const path = join(directory, 'out.log')
    const outputSize = async () => (await stat(path).catch(() => { throw new LocalToolFailure('terminal_not_found', 'The terminal session output was not found.') })).size
    let size = await outputSize()
    while (size <= offset && Date.now() < deadline && await this.running(directory, pid)) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, Math.min(READ_POLL_MS, Math.max(1, deadline - Date.now()))))
      size = await outputSize()
    }
    const running = await this.running(directory, pid)
    // Output written just before the command ended must not be missed.
    if (!running) size = await outputSize()
    const inputOffset = await this.inputOffset(directory)
    const start = Math.min(offset, size)
    const handle = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(maxBytes, size - start))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
      const next = start + bytesRead
      return {
        output: buffer.subarray(0, bytesRead).toString('utf8'),
        nextOffset: next,
        running,
        exitCode: await this.exitCode(directory),
        truncated: next < size,
        ...(inputOffset === null ? {} : { inputOffset }),
      }
    } finally { await handle.close() }
  }

  /** Bytes of input this session has accepted, or null when it doesn't take input. */
  private async inputOffset(directory: string): Promise<number | null> {
    const raw = await readFile(join(directory, 'input_offset'), 'utf8').catch(() => null)
    if (raw === null) return null
    if (!/^\d{1,15}$/.test(raw)) throw new LocalToolFailure('terminal_driver_failed', 'The terminal session input state is invalid.')
    return Number(raw)
  }

  private async saveInputOffset(directory: string, offset: number): Promise<void> {
    await writeFile(join(directory, 'input_offset.tmp'), String(offset), { mode: 0o600 })
    await rename(join(directory, 'input_offset.tmp'), join(directory, 'input_offset'))
  }

  /**
   * Types into an interactive session, at most once. The new offset is saved before the text is sent, so after a crash
   * the text may be lost but a repeated call is refused. It is put back only when nothing can have been sent.
   */
  async write(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const text = request.text
    if (typeof text !== 'string' || !text || text.includes('\0') || Buffer.byteLength(text) > COMPUTER_TERMINAL_INPUT_MAX_BYTES) {
      throw new LocalToolFailure('invalid_input', `text must be between 1 and ${COMPUTER_TERMINAL_INPUT_MAX_BYTES} bytes, without NUL.`)
    }
    const expected = integer(request.inputOffset, 'inputOffset', 0, Number.MAX_SAFE_INTEGER)
    const bytes = Buffer.from(text, 'utf8')
    return await withKeyedLock(`terminal:${this.directory(request.id)}`, async () => {
      const { directory, pid } = await this.load(request.id)
      const offset = await this.inputOffset(directory)
      if (offset === null) throw new LocalToolFailure('terminal_not_interactive', 'This session does not take input. Start a new one with interactive: true.')
      if (!await this.running(directory, pid)) throw notRunning()
      if (offset !== expected) {
        throw new LocalToolFailure('stale_input_offset', 'This session has already accepted other input, so nothing was sent. Read its output before deciding what to send.', [], { inputOffset: offset })
      }
      const pipe = await open(join(directory, 'stdin'), constants.O_WRONLY | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENXIO') throw notRunning()
        throw error
      })
      try {
        const nextInputOffset = offset + bytes.length
        await this.saveInputOffset(directory, nextInputOffset)
        let written: number
        try {
          written = (await pipe.write(bytes)).bytesWritten
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code !== 'EAGAIN' && code !== 'EPIPE') throw inputUncertain()
          await this.saveInputOffset(directory, offset)
          if (code === 'EPIPE') throw notRunning()
          throw new LocalToolFailure('input_busy', 'The command is not reading its input yet, so nothing was sent. Read its output, then try again.', [], { inputOffset: offset })
        }
        if (written !== bytes.length) throw inputUncertain()
        return { id: request.id, acceptedBytes: written, nextInputOffset }
      } finally { await pipe.close() }
    })
  }

  async cancel(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { directory, pid } = await this.load(request.id)
    const requested = request.signal ?? 'INT'
    const order = ['INT', 'TERM', 'KILL'] as const
    if (typeof requested !== 'string' || !(order as readonly string[]).includes(requested)) throw new LocalToolFailure('invalid_input', 'signal must be INT, TERM, or KILL.')
    let last = requested as (typeof order)[number]
    for (const name of order.slice(order.indexOf(last))) {
      if (!this.alive(directory, pid)) break
      last = name
      if (process.platform === 'win32') await stopWindowsTree(pid)
      else try { process.kill(-pid, `SIG${name}`) } catch (_error) { break }
      const deadline = Date.now() + CANCEL_WAIT_MS
      while (Date.now() < deadline && this.alive(directory, pid)) await new Promise((resolvePromise) => setTimeout(resolvePromise, 25))
    }
    const running = this.alive(directory, pid)
    let exitCode = await this.exitCode(directory)
    if (!running && exitCode === null) {
      exitCode = 128 + ({ INT: 2, TERM: 15, KILL: 9 } as const)[last]
      await writeFile(join(directory, 'exit.tmp'), `${exitCode}\n`, { mode: 0o600 })
      await rename(join(directory, 'exit.tmp'), join(directory, 'exit'))
    }
    return { id: request.id, running, exitCode }
  }

  async list(): Promise<Record<string, unknown>> {
    const sessions: Array<Record<string, unknown> & { started_at: number }> = []
    for (const id of await this.ids()) {
      try {
        const { directory, pid } = await this.load(id)
        const command = await readFile(join(directory, 'command'), 'utf8')
        const startedAt = Number.parseFloat(await readFile(join(directory, 'started_at'), 'utf8'))
        sessions.push({
          id, command: command.length > 500 ? `${command.slice(0, 500)}...` : command,
          running: await this.running(directory, pid), exitCode: await this.exitCode(directory), started_at: startedAt,
        })
      } catch (_error) { /* skip a damaged session */ }
    }
    sessions.sort((left, right) => right.started_at - left.started_at)
    return { sessions: sessions.slice(0, 20) }
  }

  /**
   * Whether a session's process group is running and still its own. Old sessions stay on disk, and once one has ended,
   * or the computer has restarted, its number can belong to another program. When that can't be told, it counts as the
   * session's own, so Stop doesn't leave a command running. `named` sessions were just started by the caller, so what
   * they left running is theirs whenever it began.
   */
  private async stillOwned(id: string, named: boolean): Promise<boolean> {
    const { directory, pid } = await this.load(id)
    if (!this.alive(directory, pid)) return false
    if (process.platform === 'win32') return true
    const saved = await readFile(join(directory, 'identity'), 'utf8').then(text => JSON.parse(text) as ProcessIdentity).catch(() => null)
    const current = await processIdentity(pid)
    if (saved?.boot && current.boot && saved.boot !== current.boot) return false
    const ended = await stat(join(directory, 'exit')).then(file => file.mtimeMs, () => null)
    // The first process writes its exit status last, so one still running after that is another program.
    if (current.start) return saved?.start ? saved.start === current.start : ended === null
    if (named || ended === null) return true
    // The command ended, but what it left running keeps its group. That began before the command ended.
    const started = await groupStartTimes(pid)
    return started === null || started.some(time => time <= ended)
  }

  /**
   * Stop the given sessions, or every one for host shutdown and sign-out. Returns once they have ended: a command
   * that ignores TERM is killed, so it can't keep running or keep a Mac awake.
   */
  async stopAll(ids?: Iterable<string>): Promise<void> {
    await Promise.all([...ids ?? await this.ids()].map(async (id) => {
      try { if (await this.stillOwned(id, ids !== undefined)) await this.cancel({ id, signal: 'TERM' }) } catch (_error) { /* gone */ }
    }))
  }
}

/**
 * A Mac must not go to sleep in the middle of a job. This ends with the job, or after 12 hours, so a forgotten server
 * can't keep a Mac awake forever. The screen can still turn off, and closing the lid still sleeps.
 */
function keepAwakeFor(pid: number): void {
  if (process.platform !== 'darwin') return
  const child = spawn('/usr/bin/caffeinate', ['-i', '-t', String(KEEP_AWAKE_MAX_SECONDS), '-w', String(pid)], { detached: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  child.unref()
}

function notRunning() {
  return new LocalToolFailure('terminal_not_running', 'This command has ended, so nothing was sent. Read its output.')
}

function inputUncertain() {
  return new LocalToolFailure('input_uncertain', 'Some or all of this text may have been sent. Read the output and do not send it again.')
}

function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new LocalToolFailure('invalid_input', `${name} must be an integer between ${min} and ${max}.`)
  }
  return value
}
