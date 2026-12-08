import { createHash, randomUUID } from 'node:crypto'
import { closeSync, openSync, writeSync } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  COMMAND_OUTPUT_LOG_KEEP,
  COMMAND_OUTPUT_LOG_MAX_AGE_MS,
  COMMAND_OUTPUT_LOG_MAX_BYTES,
  COMMAND_OUTPUT_MAX_CHARS,
  OUTPUT_GAP,
  limitCommandOutput,
} from '@layernorm/overlay-agent-bridge-protocol'

/** A UTF-16 character is at most three UTF-8 bytes, so each end always covers the largest limit. */
const END_BYTES = COMMAND_OUTPUT_MAX_CHARS * 3
/** How much of each stream a caller gets when it doesn't ask for shortened output. */
export const LOCAL_EXEC_MAX_OUTPUT_BYTES = 256 * 1024
const HEAD_BYTES = Math.max(END_BYTES, LOCAL_EXEC_MAX_OUTPUT_BYTES)

const LOG_PRUNE_INTERVAL_MS = 60 * 60 * 1000

export function localCommandOutputDirectory(stateDirectory: string): string {
  return join(stateDirectory, 'local-tools', 'command-output')
}

/** Each private thread saves its own command logs, so deleting it deletes them too. */
export function threadOutputDirectory(stateDirectory: string, threadId: string): string {
  return join(localCommandOutputDirectory(stateDirectory), createHash('sha256').update(threadId).digest('hex'))
}

/** False if any are left. */
export async function deleteThreadOutput(stateDirectory: string, threadId: string): Promise<boolean> {
  return await rm(threadOutputDirectory(stateDirectory, threadId), { recursive: true, force: true }).then(() => true, () => false)
}

/** Keeps the first and last bytes of a stream, however long it gets. */
class StreamEnds {
  private head: Buffer[] = []
  private headSize = 0
  private tail: Buffer[] = []
  private tailSize = 0
  private dropped = false

  push(chunk: Buffer): void {
    const first = chunk.subarray(0, HEAD_BYTES - this.headSize)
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

  /** The first 256 KB, and nothing after it. */
  start(): { text: string; cut: boolean } {
    const head = Buffer.concat(this.head)
    return {
      text: head.subarray(0, LOCAL_EXEC_MAX_OUTPUT_BYTES).toString('utf8'),
      cut: this.headSize + this.tailSize > LOCAL_EXEC_MAX_OUTPUT_BYTES,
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
async function pruneLogs(directory: string, keep: number): Promise<void> {
  const logs: Array<{ path: string; modified: number }> = []
  for (const name of await readdir(directory).catch(() => [])) {
    if (!/^[0-9a-f-]{36}\.log$/.test(name)) continue
    const path = join(directory, name)
    const stats = await stat(path).catch(() => null)
    if (stats) logs.push({ path, modified: stats.mtimeMs })
  }
  logs.sort((left, right) => right.modified - left.modified)
  const oldest = Date.now() - COMMAND_OUTPUT_LOG_MAX_AGE_MS
  await Promise.all(logs.filter((log, index) => index >= keep || log.modified < oldest)
    .map(log => rm(log.path, { force: true }).catch(() => undefined)))
}

/** The shared folder's logs, and those of each private thread, whose folder is named after a hash. */
async function pruneAllLogs(stateDirectory: string): Promise<void> {
  const root = localCommandOutputDirectory(stateDirectory)
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const folders = entries.filter(entry => entry.isDirectory() && /^[0-9a-f]{64}$/.test(entry.name)).map(entry => join(root, entry.name))
  for (const folder of [root, ...folders]) await pruneLogs(folder, COMMAND_OUTPUT_LOG_KEEP)
}

/** Removes old logs now and every hour, so they go even where no other command runs. Returns how to stop. */
export function keepCommandLogsPruned(stateDirectory: string): () => void {
  const prune = () => void pruneAllLogs(stateDirectory).catch(() => undefined)
  prune()
  const timer = setInterval(prune, LOG_PRUNE_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}

/** Collects a command's output. The whole log, both streams in order, is kept on this computer only if some is left out. */
export class CommandOutput {
  private readonly streams = { stdout: new StreamEnds(), stderr: new StreamEnds() }
  private logged = 0

  private constructor(private readonly path: string, private descriptor: number | null) {}

  /** Without a folder, no log is kept. A log that can't be created never stops the command. */
  static async open(directory: string | null): Promise<CommandOutput> {
    if (!directory) return new CommandOutput('', null)
    const path = join(directory, `${randomUUID()}.log`)
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await pruneLogs(directory, COMMAND_OUTPUT_LOG_KEEP - 1)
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

  /**
   * With a limit, both ends of the output. Without one, only its start: Overlay's own commands (and older servers) end
   * their output with a marker and treat it as complete when the marker arrives. Keeping the end would keep the marker
   * of a listing with lines missing, and those files would look deleted.
   */
  async finish(maxChars?: number): Promise<{ stdout: string; stderr: string; truncated: boolean; outputPath?: string }> {
    if (maxChars === undefined) {
      await this.discard()
      const [stdout, stderr] = [this.streams.stdout.start(), this.streams.stderr.start()]
      return { stdout: stdout.text, stderr: stderr.text, truncated: stdout.cut || stderr.cut }
    }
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
    if (this.path) await rm(this.path, { force: true }).catch(() => undefined)
  }
}

/** Whether a path names a saved log directly inside this folder, so it can be read without a folder approval. */
export function isCommandOutputLog(directory: string, path: string): boolean {
  return dirname(path) === directory && /^[0-9a-f-]{36}\.log$/.test(path.slice(directory.length + 1))
}
