import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LocalToolFailure } from './local-tools-errors.js'

export type HelperEvent = 'stop' | 'paused' | 'resumed' | 'allow' | 'deny'

/** What `ComputerUse` needs from the Mac helper (`native/`). Tests use a fake. */
export interface ComputerHelper {
  call(method: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>
  onEvent(listener: (event: HelperEvent) => void): void
  stop(): void
}

/** The helper Overlay Desktop ships beside the host, or null where there is none (other systems, and the host from npm). */
export function computerHelperPath(platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'darwin') return null
  const path = fileURLToPath(new URL('./overlay-computer-helper', import.meta.url))
  return existsSync(path) ? path : null
}

const CALL_TIMEOUT_MS = 30_000

/**
 * The helper as one long-lived process that answers JSON lines. It starts with the first call and again after it ends,
 * never keeps the host alive, and ends by itself when the host does.
 */
export class ComputerHelperProcess implements ComputerHelper {
  private child: ChildProcessWithoutNullStreams | null = null
  private readonly waiting = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  private readonly listeners: Array<(event: HelperEvent) => void> = []
  private next = 1

  constructor(private readonly path: string) {}

  onEvent(listener: (event: HelperEvent) => void): void { this.listeners.push(listener) }

  call(method: string, args: Record<string, unknown> = {}, timeoutMs = CALL_TIMEOUT_MS): Promise<Record<string, unknown>> {
    const child = this.child ?? this.start()
    const id = this.next++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // One that no longer answers would block every later call, so the next one starts a new process.
        this.end(child, new LocalToolFailure('helper_timeout', 'The app did not respond in time. Try again, or use another way.'))
      }, timeoutMs)
      this.waiting.set(id, { resolve, reject, timer })
      child.stdin.write(`${JSON.stringify({ ...args, id, method })}\n`)
    })
  }

  stop(): void { if (this.child) this.end(this.child, new LocalToolFailure('helper_stopped', 'Computer use was stopped.')) }

  private start(): ChildProcessWithoutNullStreams {
    const child = spawn(this.path, [], { stdio: 'pipe' })
    this.child = child
    for (const part of [child, child.stdin, child.stdout, child.stderr]) (part as unknown as { unref?: () => void }).unref?.()
    child.stderr.resume()
    let pending = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) this.hear(line)
    })
    const ended = () => this.end(child, new LocalToolFailure('helper_ended', 'The part of Overlay that uses apps ended unexpectedly. Try once more.'))
    child.stdin.on('error', ended)
    child.on('error', ended)
    child.on('exit', ended)
    return child
  }

  private hear(line: string): void {
    let message: { id?: number; event?: string; result?: Record<string, unknown>; error?: { code?: string; message?: string; missing?: string[] } }
    try { message = JSON.parse(line) } catch { return }
    if (message.event) {
      if (message.event !== 'ready') for (const listener of this.listeners) listener(message.event as HelperEvent)
      return
    }
    const call = message.id === undefined ? undefined : this.waiting.get(message.id)
    if (!call) return
    this.waiting.delete(message.id!)
    clearTimeout(call.timer)
    if (message.error) call.reject(new LocalToolFailure(message.error.code ?? 'action_failed', message.error.message ?? 'The action failed.', message.error.missing ?? []))
    else call.resolve(message.result ?? {})
  }

  private end(child: ChildProcessWithoutNullStreams, reason: Error): void {
    if (this.child !== child) return
    this.child = null
    child.kill()
    for (const call of this.waiting.values()) { clearTimeout(call.timer); call.reject(reason) }
    this.waiting.clear()
  }
}
