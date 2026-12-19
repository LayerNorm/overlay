import {
  mkdirSync,
  openSync,
  closeSync,
  writeFileSync,
  readFileSync,
  fsyncSync,
  renameSync,
  lstatSync,
  constants,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import type { HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import type { HarnessRunnerCheckpoint } from '@/server/harness/ports'

export type SavedRun = {
  snapshot: HarnessSnapshot
  checkpoint: HarnessRunnerCheckpoint
  artifacts: ReturnType<ReturnType<typeof import('./artifacts').runArtifacts>['save']>
  operations: string[]
  children: [string, HarnessSnapshot][]
}

// Publish only at a settled workflow boundary. Claim by rename so two processes
// cannot both replay a checkpoint. Never restart a partially executed segment.
export function checkpointStore(directory: string, identity: unknown) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stat = lstatSync(directory)
  if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid?.())
    throw new Error('Expected a private run directory.')
  const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
  const ready = join(directory, key + '.ready')
  const active = join(directory, key + '.active')
  function claim(): SavedRun | undefined {
    const lock = openSync(active, 'wx', 0o600)
    closeSync(lock)
    try {
      renameSync(ready, active)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    const fd = openSync(active, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const saved = JSON.parse(readFileSync(fd, 'utf8'))
      if (
        saved.key !== key ||
        saved.checkpoint?.version !== 1 ||
        saved.snapshot?.modelReservation ||
        saved.snapshot?.status !== 'running'
      )
        throw new Error('Invalid continuation.')
      return saved
    } finally {
      closeSync(fd)
    }
  }
  function publish(run: SavedRun) {
    if (run.snapshot.modelReservation || run.snapshot.status !== 'running')
      throw new Error('Unsettled continuation.')
    const tmp = join(directory, randomUUID() + '.tmp')
    const fd = openSync(tmp, 'wx', 0o600)
    try {
      writeFileSync(fd, JSON.stringify({ ...run, key }))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, ready)
    unlinkSync(active)
  }
  return { claim, publish }
}
