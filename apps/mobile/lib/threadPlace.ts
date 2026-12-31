import { effectiveAgentEnvironmentStatus } from '../../../src/shared/agents/environment-status'
import { localPathName } from '../../../src/shared/agents/local-paths'
import { MAC_WORK_FOLDER, folderKey, folderLabel, type ThreadComputer, type ThreadFolder, type ThreadWork } from '../../../src/shared/agents/thread-work'
import { groupComputers } from '../../../src/shared/agents/your-computers'

/** What a thread's place sheet offers (internal/develop/thread-folders.md): the computers, then the folders they allow. */

type OwnComputer = {
  environmentId: string
  name: string
  status: string
  lastSeenAt: number | null
  platform?: string
  pausedAt?: number
  createdAt?: number
  roots: string[]
}

export type PlaceChoice = { id: string; name: string; online: boolean; off: boolean; lastSeenAt: number | null; selected: boolean }

/** The person's computers, one entry each however often it connected. */
export function placeChoices(macs: readonly OwnComputer[], computer: ThreadComputer, now: number): PlaceChoice[] {
  return groupComputers(macs.map((mac) => ({
    ...mac,
    id: mac.environmentId,
    kind: 'local',
    status: effectiveAgentEnvironmentStatus(mac, now),
    filesystemGrant: { mode: 'selected_roots', roots: mac.roots },
  }))).computers.map(({ computer: mac, rows }) => ({
    id: mac.id,
    name: mac.name,
    online: mac.status === 'online',
    off: rows.some(({ pausedAt }) => pausedAt !== undefined),
    lastSeenAt: mac.lastSeenAt,
    selected: computer.kind === 'mac' && rows.some(({ id }) => id === computer.environmentId),
  }))
}

export type FolderChoice = { key: string; title: string; detail?: string; folder: ThreadFolder; selected: boolean }

export function folderChoices(work: ThreadWork, options: {
  macs: readonly OwnComputer[]
  folders: readonly { fileId: string; name: string; path: string }[]
}, repositories: readonly { repository: string; installationId: number }[]): { computer: FolderChoice[]; files: FolderChoice[]; github: FolderChoice[] } {
  const chosen = work.folders[0]
  const computer = work.computer ?? { kind: 'cloud' }
  const choice = (folder: ThreadFolder, title: string, detail?: string): FolderChoice => ({
    key: folderKey(folder), title, detail, folder, selected: Boolean(chosen && folderKey(chosen) === folderKey(folder)),
  })
  const own = computer.kind === 'mac' ? computer.environmentId : null
  // The work folder only holds copies; a thread with no folder already works there.
  const paths = new Set((options.macs.find((mac) => mac.environmentId === own)?.roots ?? []).filter((path) => localPathName(path) !== MAC_WORK_FOLDER))
  if (chosen?.source === 'mac') paths.add(chosen.path)
  return {
    computer: own ? [...paths].map((path) => choice({ source: 'mac', environmentId: own, path }, localPathName(path), path)) : [],
    files: options.folders.map((item) => choice({ source: 'overlay', fileId: item.fileId, name: item.name }, item.name, item.path === item.name ? undefined : item.path)),
    // Repositories are cloned in the cloud only.
    github: own ? [] : repositories.map((item) => choice({ source: 'github', ...item }, item.repository.split('/')[1] ?? item.repository, item.repository)),
  }
}

/** "Cloud", "Cloud · Website" or "MacBook Pro · open-house-site". */
export function placeLabel(work: ThreadWork, computerName: string | null): { computer: string; folder: string | null } {
  return {
    computer: work.computer?.kind === 'mac' ? computerName ?? 'A computer' : 'Cloud',
    folder: work.folders.length ? work.folders.map(folderLabel).join(', ') : null,
  }
}

/** "Last seen 5 minutes ago", in the words people use. */
export function lastSeenLabel(lastSeenAt: number | null | undefined, now: number): string {
  if (!lastSeenAt) return 'Offline'
  const minutes = Math.floor(Math.max(0, now - lastSeenAt) / 60_000)
  if (minutes < 1) return 'Last seen just now'
  const [count, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 24 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / (24 * 60)), 'day']
  return `Last seen ${count} ${unit}${count === 1 ? '' : 's'} ago`
}

export function computerStateLabel(computer: { online: boolean; off: boolean; lastSeenAt?: number | null }, now: number): string {
  if (computer.off) return 'Off for agents'
  return computer.online ? 'Online' : lastSeenLabel(computer.lastSeenAt, now)
}
