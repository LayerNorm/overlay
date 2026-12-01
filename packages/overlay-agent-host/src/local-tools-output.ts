import { randomUUID } from 'node:crypto'
import { closeSync, openSync, writeSync } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  COMMAND_OUTPUT_DEFAULT_CHARS,
  COMMAND_OUTPUT_LOG_KEEP,
  COMMAND_OUTPUT_LOG_MAX_AGE_MS,
  COMMAND_OUTPUT_LOG_MAX_BYTES,
  COMMAND_OUTPUT_MAX_CHARS,
  OUTPUT_GAP,
  limitCommandOutput,
} from '@layernorm/overlay-agent-bridge-protocol'

/** A UTF-16 character is at most three UTF-8 bytes, so each end always covers the largest limit. */
const END_BYTES = COMMAND_OUTPUT_MAX_CHARS * 3

export function localCommandOutputDirectory(stateDirectory: string): string {
  return join(stateDirectory, 'local-tools', 'command-output')
}

/** Keeps the first and last bytes of a stream, however long it gets. */
class StreamEnds {
  private head: Buffer[] = []
  private headSize = 0
  private tail: Buffer[] = []
  private tailSize = 0
  private dropped = false

  push(chunk: Buffer): void {
    const first = chunk.subarray(0, END_BYTES - this.headSize)
    if (first.length) { this.head.push(first); this.headSize += first.length }
    const rest = chunk.subarray(first.length)
    if (!rest.length) return
    this.tail.push(rest)
    this.tailSize += rest.length
    while (this.tail.length && this.tailSize - this.tail[0]!.length >= END_BYTES) {
      this.tailSize -= this.tail.shift()!.length
      this.dropped = true
    }
  }

  text(): string {
    const head = Buffer.concat(this.head)
    const tail = Buffer.concat(this.tail)
    // Without a gap the two ends join exactly, even in the middle of a character.
    return this.dropped ? head.toString('utf8') + OUTPUT_GAP + tail.toString('utf8') : Buffer.concat([head, tail]).toString('utf8')
  }
}

/** Removes old logs, so saved output can't fill the disk or outlive its use. */
async function pruneLogs(directory: string): Promise<void> {
  const logs: Array<{ path: string; modified: number }> = []
  for (const name of await readdir(directory).catch(() => [])) {
    if (!/^[0-9a-f-]{36}\.log$/.test(name)) continue
    const path = join(directory, name)
    const stats = await stat(path).catch(() => null)
    if (stats) logs.push({ path, modified: stats.mtimeMs })
  }
  logs.sort((left, right) => right.modified - left.modified)
  const oldest = Date.now() - COMMAND_OUTPUT_LOG_MAX_AGE_MS
  await Promise.all(logs.filter((log, index) => index >= COMMAND_OUTPUT_LOG_KEEP - 1 || log.modified < oldest)
    .map(log => rm(log.path, { force: true }).catch(() => undefined)))
}

/** Collects a command's output. The whole log, both streams in order, is kept on this computer only if some is left out. */
export class CommandOutput {
  private readonly streams = { stdout: new StreamEnds(), stderr: new StreamEnds() }
  private logged = 0

  private constructor(private readonly path: string, private descriptor: number | null) {}

  /** A log that can't be created never stops the command. */
  static async open(directory: string): Promise<CommandOutput> {
    const path = join(directory, `${randomUUID()}.log`)
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await pruneLogs(directory)
      return new CommandOutput(path, openSync(path, 'wx', 0o600))
    } catch (_error) { return new CommandOutput(path, null) }
  }

  push(stream: 'stdout' | 'stderr', chunk: Buffer): void {
    this.streams[stream].push(chunk)
    if (this.descriptor === null) return
    const part = chunk.subarray(0, COMMAND_OUTPUT_LOG_MAX_BYTES - this.logged)
    try {
      for (let written = 0; written < part.length;) written += writeSync(this.descriptor, part, written)
      this.logged += part.length
    } catch (_error) {
      // A full disk: an incomplete log must not be offered as the whole output.
      this.close()
      void rm(this.path, { force: true }).catch(() => undefined)
    }
  }

  private close(): void {
    if (this.descriptor === null) return
    try { closeSync(this.descriptor) } catch (_error) { /* already closed */ }
    this.descriptor = null
  }

  async finish(maxChars = COMMAND_OUTPUT_DEFAULT_CHARS): Promise<{ stdout: string; stderr: string; truncated: boolean; outputPath?: string }> {
    const output = limitCommandOutput({ stdout: this.streams.stdout.text(), stderr: this.streams.stderr.text() }, maxChars)
    const saved = this.descriptor !== null
    this.close()
    if (output.truncated && saved) return { ...output, outputPath: this.path }
    await rm(this.path, { force: true }).catch(() => undefined)
    return output
  }

  /** For a command that never started. */
  async discard(): Promise<void> {
    this.close()
    await rm(this.path, { force: true }).catch(() => undefined)
  }
}

/** Whether a path names a saved log directly inside this folder, so it can be read without a folder approval. */
export function isCommandOutputLog(directory: string, path: string): boolean {
  return dirname(path) === directory && /^[0-9a-f-]{36}\.log$/.test(path.slice(directory.length + 1))
}
