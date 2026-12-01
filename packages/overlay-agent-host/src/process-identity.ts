import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

/**
 * Tells a process from a later one with the same number. Both values are only ever compared with ones read the same
 * way, so time zones and clock changes don't matter.
 */
export type ProcessIdentity = {
  /** This start of the computer. */
  boot: string | null
  /** When the process started, or null if it's gone or can't be read. */
  start: string | null
}

const run = promisify(execFile)
/** One zone and language, so the same moment always reads the same. */
const PS_ENV = { ...process.env, LC_ALL: 'C', TZ: 'UTC' }

async function readBoot(): Promise<string | null> {
  if (process.platform === 'linux') return (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim() || null
  if (process.platform === 'darwin') return (await run('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'])).stdout.trim() || null
  return null
}

async function readStart(pid: number): Promise<string | null> {
  if (process.platform === 'linux') {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8')
    // The name in parentheses can hold spaces. The start time, in ticks since boot, is the 20th value after it.
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null
  }
  if (process.platform === 'darwin') return (await run('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: PS_ENV })).stdout.trim() || null
  return null
}

export async function processIdentity(pid: number): Promise<ProcessIdentity> {
  const [boot, start] = await Promise.all([readBoot().catch(() => null), readStart(pid).catch(() => null)])
  return { boot, start }
}

/** When each process of a group started, in milliseconds, or null if that can't be read. */
export async function groupStartTimes(group: number): Promise<number[] | null> {
  const listed = await run('ps', ['-A', '-o', 'pgid=,lstart='], { env: PS_ENV, maxBuffer: 8 * 1024 * 1024 }).catch(() => null)
  if (!listed) return null
  const times = listed.stdout.split('\n').flatMap((line) => {
    const [, id, started] = /^\s*(\d+)\s+(.+?)\s*$/.exec(line) ?? []
    return Number(id) === group ? [Date.parse(`${started} UTC`)] : []
  })
  return times.length === 0 || times.some(Number.isNaN) ? null : times
}
