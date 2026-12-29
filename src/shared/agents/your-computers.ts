import { localPathName } from './local-paths'
import { MAC_WORK_FOLDER } from './thread-work'

/**
 * One entry per computer (internal/develop/local-computer.md). Every app folder on a computer connects by itself, and
 * so does a reconnect, so one Mac can have several rows. Rows with the same name, system and home folder are the same
 * computer. Chrome belongs to the computer it was matched to (`computerEnvironmentId`), and stands alone otherwise.
 */
export type ComputerRow = {
  id: string
  kind: string
  name: string
  status: string
  platform?: string
  filesystemGrant?: unknown
  lastSeenAt?: number | null
  createdAt?: number
  pausedAt?: number
  computerEnvironmentId?: string
}

/** How often the desktop app's page says it is open, and how long that counts. A hidden page's timers slow to a minute. */
export const COMPUTER_PAGE_REPORT_MS = 30_000
export const COMPUTER_PAGE_WINDOW_MS = 150_000

export function grantRoots(grant: unknown): string[] {
  const value = grant as { mode?: string; roots?: unknown } | null | undefined
  return value?.mode === 'selected_roots' && Array.isArray(value.roots)
    ? value.roots.filter((root): root is string => typeof root === 'string') : []
}

function system(platform: string | undefined): string {
  return (platform ?? '').trim().split(/\s+/)[0]!.toLowerCase()
}

/** Name, system and the home folder its work folder is in. */
export function computerKey(row: Pick<ComputerRow, 'name' | 'platform' | 'filesystemGrant'>): string {
  const work = grantRoots(row.filesystemGrant).find((root) => localPathName(root) === MAC_WORK_FOLDER) ?? ''
  return JSON.stringify([row.name.trim().replace(/\.local$/i, '').toLowerCase(), system(row.platform), work.toLowerCase()])
}

export type ComputerGroup<Row extends ComputerRow> = {
  id: string
  /** The connection in use: an online one, else the one seen last. */
  computer: Row
  /** Every row of this computer, `computer` first. */
  rows: Row[]
  browsers: Row[]
}

const seen = (row: ComputerRow) => row.lastSeenAt ?? row.createdAt ?? 0

/** The person's usable rows as computers, plus the browsers no computer was matched to. Newest first. */
export function groupComputers<Row extends ComputerRow>(rows: readonly Row[]): { computers: ComputerGroup<Row>[]; browsers: Row[] } {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    if (row.kind !== 'local') continue
    const key = computerKey(row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const computers = [...groups.values()].map((members): ComputerGroup<Row> => {
    const ordered = [...members].sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online') || seen(b) - seen(a))
    return { id: ordered[0]!.id, computer: ordered[0]!, rows: ordered, browsers: [] }
  }).sort((a, b) => Number(b.computer.status === 'online') - Number(a.computer.status === 'online') || seen(b.computer) - seen(a.computer))
  const browsers: Row[] = []
  for (const row of rows) {
    if (row.kind !== 'browser') continue
    const home = computers.find((group) => group.rows.some(({ id }) => id === row.computerEnvironmentId))
    ;(home?.browsers ?? browsers).push(row)
  }
  return { computers, browsers }
}

/** Whether the desktop app's page is open there and will pick up what a browser sends. */
export function computerPageOpen(row: { remoteSeenAt?: number | null }, now: number): boolean {
  return (row.remoteSeenAt ?? 0) >= now - COMPUTER_PAGE_WINDOW_MS
}
