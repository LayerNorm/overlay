import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { withKeyedLock } from './keyed-lock.js'
import { realLocation } from './local-tools-paths.js'

/** Larger files aren't copied, so undo leaves them as they are and says so. */
export const CHECKPOINT_FILE_MAX_BYTES = 10 * 1024 * 1024
/** Files one turn can save copies of. Past this, more changes in the turn aren't covered. */
export const CHECKPOINT_MAX_FILES = 500

type Entry = {
  path: string
  /** Whether the file was there before the turn changed it. */
  existed: boolean
  /** The copy of the file before the turn, in the checkpoint's folder. Absent when it was too large to copy. */
  copy?: string
  mode?: number
  /** The file's SHA-256 after the turn's last change to it, or null when that change didn't save. */
  after: string | null
}

type Manifest = { version: 1; turnId: string; createdAt: number; entries: Entry[]; full?: boolean }

export type CheckpointSummary = { turnId: string; createdAt: number; files: number }
export type UndoResult = {
  restored: string[]
  removed: string[]
  /** Left alone, each with why: changed since, too large to have been copied, or not readable now. */
  skipped: { path: string; reason: 'changed' | 'too_large' | 'failed' }[]
}

export function checkpointsRoot(stateDirectory: string): string {
  return join(stateDirectory, 'checkpoints')
}

function threadFolder(stateDirectory: string, threadId: string): string {
  // Thread ids come from the protocol's id schema; hashing keeps any of them a single safe folder name.
  return join(checkpointsRoot(stateDirectory), createHash('sha256').update(threadId).digest('hex').slice(0, 32))
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function readManifest(folder: string): Promise<Manifest | null> {
  try {
    const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8')) as Manifest
    return manifest?.version === 1 && Array.isArray(manifest.entries) ? manifest : null
  } catch { return null }
}

async function writeManifest(folder: string, manifest: Manifest): Promise<void> {
  const temporary = join(folder, `.manifest-${randomUUID()}.tmp`)
  await writeFile(temporary, JSON.stringify(manifest), { mode: 0o600 })
  await rename(temporary, join(folder, 'manifest.json'))
}

/**
 * Copies of the files one private-thread turn writes or edits, kept in the host's state folder so the person can
 * undo the turn. A thread keeps only its latest turn that changed files: that turn's first change replaces the
 * previous checkpoint. Changes made through shell commands aren't seen, so they aren't covered.
 */
export class TurnCheckpoint {
  private readonly folder: string
  private manifest: Manifest | null = null
  private started = false

  constructor(private readonly stateDirectory: string, private readonly threadId: string, private readonly turnId: string) {
    this.folder = threadFolder(stateDirectory, threadId)
  }

  /** Before a write: saves the file's current contents the first time this turn changes it. */
  async before(path: string): Promise<void> {
    const real = await realLocation(path)
    await withKeyedLock(`checkpoint:${this.folder}`, async () => {
      const manifest = await this.start()
      if (manifest.entries.some(entry => entry.path === real)) return
      if (manifest.entries.length >= CHECKPOINT_MAX_FILES) {
        if (!manifest.full) { manifest.full = true; await writeManifest(this.folder, manifest) }
        return
      }
      const stats = await lstat(real).catch(() => null)
      const entry: Entry = { path: real, existed: Boolean(stats), after: null }
      if (stats && !stats.isFile()) return
      if (stats && stats.size <= CHECKPOINT_FILE_MAX_BYTES) {
        entry.copy = `${manifest.entries.length}.bin`
        entry.mode = stats.mode & 0o777
        await writeFile(join(this.folder, entry.copy), await readFile(real), { mode: 0o600 })
      }
      manifest.entries.push(entry)
      await writeManifest(this.folder, manifest)
    })
  }

  /** After a write: records what the file now holds, so undo can tell whether anything changed it since. */
  async after(path: string): Promise<void> {
    const real = await realLocation(path)
    await withKeyedLock(`checkpoint:${this.folder}`, async () => {
      const manifest = this.manifest
      const entry = manifest?.entries.find(candidate => candidate.path === real)
      if (!manifest || !entry) return
      entry.after = await readFile(real).then(sha256, () => null)
      await writeManifest(this.folder, manifest)
    })
  }

  private async start(): Promise<Manifest> {
    if (this.manifest) return this.manifest
    if (!this.started) {
      this.started = true
      await rm(this.folder, { recursive: true, force: true })
      await mkdir(this.folder, { recursive: true, mode: 0o700 })
    }
    this.manifest = { version: 1, turnId: this.turnId, createdAt: Date.now(), entries: [] }
    await writeManifest(this.folder, this.manifest)
    return this.manifest
  }
}

/** The thread's latest turn that changed files, if its changes can still be undone. */
export async function latestCheckpoint(stateDirectory: string, threadId: string): Promise<CheckpointSummary | null> {
  const manifest = await readManifest(threadFolder(stateDirectory, threadId))
  if (!manifest || manifest.entries.length === 0) return null
  return { turnId: manifest.turnId, createdAt: manifest.createdAt, files: manifest.entries.length }
}

/**
 * Puts back each file the turn changed, only if it still holds exactly what the turn left there; a file changed since
 * (by the person, a later command or another program) is left alone. A file the turn created is removed. The
 * checkpoint is then deleted, so undoing twice does nothing.
 */
export async function undoCheckpoint(stateDirectory: string, threadId: string, turnId: string): Promise<UndoResult | null> {
  const folder = threadFolder(stateDirectory, threadId)
  return await withKeyedLock(`checkpoint:${folder}`, async () => {
    const manifest = await readManifest(folder)
    if (!manifest || manifest.turnId !== turnId) return null
    const result: UndoResult = { restored: [], removed: [], skipped: [] }
    for (const entry of [...manifest.entries].reverse()) {
      await withKeyedLock(`file:${entry.path}`, async () => {
        const current = await readFile(entry.path).then(sha256, (error: NodeJS.ErrnoException) => error.code === 'ENOENT' ? null : undefined)
        if (current === undefined) { result.skipped.push({ path: entry.path, reason: 'failed' }); return }
        if (current !== entry.after) { result.skipped.push({ path: entry.path, reason: 'changed' }); return }
        if (!entry.existed) {
          await rm(entry.path, { force: true })
          result.removed.push(entry.path)
          return
        }
        if (!entry.copy) { result.skipped.push({ path: entry.path, reason: 'too_large' }); return }
        try {
          const bytes = await readFile(join(folder, entry.copy))
          await mkdir(dirname(entry.path), { recursive: true })
          const temporary = join(dirname(entry.path), `.overlay-${randomUUID()}.tmp`)
          try {
            const handle = await open(temporary, 'wx', 0o600)
            try { await handle.writeFile(bytes); await handle.chmod(entry.mode ?? 0o644) } finally { await handle.close() }
            await rename(temporary, entry.path)
          } finally { await rm(temporary, { force: true }) }
          result.restored.push(entry.path)
        } catch {
          result.skipped.push({ path: entry.path, reason: 'failed' })
        }
      })
    }
    await rm(folder, { recursive: true, force: true })
    return result
  })
}

/** With the thread: its copies can hold anything its files held. False when they're still there. */
export async function deleteCheckpoints(stateDirectory: string, threadId: string): Promise<boolean> {
  return await rm(threadFolder(stateDirectory, threadId), { recursive: true, force: true }).then(() => true, () => false)
}

/** The service's `checkpoint` and `undo` requests, for a thread its owner has been checked for. */
export async function checkpointRequest(
  stateDirectory: string,
  threadId: string,
  request: { method: 'checkpoint' } | { method: 'undo'; turnId: string },
  running: boolean,
): Promise<{ checkpoint: CheckpointSummary | null } | { undone: UndoResult | null }> {
  if (request.method === 'checkpoint') return { checkpoint: await latestCheckpoint(stateDirectory, threadId) }
  // A running turn may still be changing these files.
  if (running) throw new Error('Stop the thread before undoing its changes.')
  return { undone: await undoCheckpoint(stateDirectory, threadId, request.turnId) }
}
