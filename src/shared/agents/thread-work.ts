/**
 * Where an agent thread works: the computer that runs it and the folders chosen for it
 * (internal/develop/thread-folders.md). Chosen Overlay folders are copied onto the computer when a run
 * starts and changes are saved back when it ends; GitHub repositories are cloned; folders on the person's own computer
 * are used in place. Both can change between replies. Moving the whole thread, with its agent loop, onto the person's
 * computer is separate (convex/agents/threadMoves.ts).
 */

import { isFullLocalPath, joinLocalPath, localPathName, trimLocalPath } from './local-paths'

/**
 * The agent's cloud Computer, or the thread owner's own computer (stored as `mac`, the first platform it ran on).
 * Never a teammate's computer.
 */
export type ThreadComputer = { kind: 'cloud' } | { kind: 'mac'; environmentId: string }

export type ThreadFolder =
  | { source: 'overlay'; fileId: string; name: string }
  | { source: 'github'; repository: string; installationId: number }
  | { source: 'mac'; environmentId: string; path: string }

export type ThreadWork = { computer?: ThreadComputer; folders: ThreadFolder[] }

export const THREAD_WORK_MAX_FOLDERS = 5

/**
 * Cloud Computers keep copies and clones in `workspace` inside the home folder, as the agent sees it. The computer's
 * file API only reads and writes under the home folder and /tmp, so a root such as /workspace can't be used.
 */
export const CLOUD_WORK_ROOT = '~/workspace'
export const CLOUD_WORK_FOLDER = 'workspace'

/** On the person's own computer, copies of Overlay folders go in this folder. */
export const MAC_WORK_FOLDER = 'Overlay Files'

/**
 * Where Overlay Files folders are copied on the person's own computer. The desktop app approves `~/Overlay Files`
 * first, so that folder is used as it is; a computer connected with other folders keeps copies inside its first one.
 */
export function localWorkBase(firstRoot: string | undefined, homeDirectory: string): string {
  const root = trimLocalPath(firstRoot ?? homeDirectory)
  return localPathName(root) === MAC_WORK_FOLDER ? root : joinLocalPath(root, MAC_WORK_FOLDER)
}

/** A run copies the folder when it starts and saves it back when it ends, so the folder waits for the reply. */
export const THREAD_WORK_BUSY = 'THREAD_WORK_BUSY'

/** A cloud thread that moved to the person's computer runs no more cloud turns; it continues there. */
export const THREAD_MOVED_TO_COMPUTER = 'THREAD_MOVED_TO_COMPUTER'

/** Free runs agent threads on the person's computer only. */
export const CLOUD_THREADS_NEED_PLAN = 'CLOUD_THREADS_NEED_PLAN'

/** What a run reads, with what the person changed after a message. */
export type ChosenThreadWork = ThreadWork & { folderChanged?: true; computerChanged?: true }

/** Nothing chosen runs in the cloud. */
export function sameThreadComputer(left: ThreadWork, right: ThreadWork): boolean {
  const computer = (work: ThreadWork) => (work.computer?.kind === 'mac' ? `mac:${work.computer.environmentId}` : 'cloud')
  return computer(left) === computer(right)
}

export function sameThreadFolders(left: readonly ThreadFolder[], right: readonly ThreadFolder[]): boolean {
  return left.length === right.length && left.every((folder, index) => folderKey(folder) === folderKey(right[index]!))
}

/** Whether two choices are the same computer and the same folders, in order. */
export function sameThreadWork(left: ThreadWork, right: ThreadWork): boolean {
  return sameThreadComputer(left, right) && sameThreadFolders(left.folders, right.folders)
}

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/

export function isValidRepository(value: string): boolean {
  return REPOSITORY.test(value) && !value.split('/').some((part) => part === '.' || part === '..')
}

/** A folder or repository name that is safe as one path segment on any computer. */
export function workDirectoryName(name: string): string {
  // Windows refuses `<>"|?*` anywhere, a dot or space at the end, and its old device names.
  const cleaned = name.normalize('NFC').replace(/[\\/:<>"|?*\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 120).replace(/[. ]+$/, '')
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned || 'folder'
}

export function folderKey(folder: ThreadFolder): string {
  if (folder.source === 'overlay') return `overlay:${folder.fileId}`
  if (folder.source === 'github') return `github:${folder.repository.toLowerCase()}`
  return `mac:${folder.environmentId}:${folder.path}`
}

export function folderLabel(folder: ThreadFolder): string {
  if (folder.source === 'overlay') return folder.name
  if (folder.source === 'github') return folder.repository.split('/')[1] ?? folder.repository
  return localPathName(folder.path)
}

/**
 * The computer a thread's folders allow. A folder on a computer pins the thread to it, and GitHub repositories are cloned
 * only on cloud Computers. Returns why the combination can't run, or null when it can.
 */
export function threadWorkProblem(work: ThreadWork): string | null {
  if (work.folders.length > THREAD_WORK_MAX_FOLDERS) return `A thread can use at most ${THREAD_WORK_MAX_FOLDERS} folders.`
  const keys = new Set(work.folders.map(folderKey))
  if (keys.size !== work.folders.length) return 'A folder is listed twice.'
  const macFolders = work.folders.filter((folder) => folder.source === 'mac')
  const macs = new Set(macFolders.map((folder) => folder.environmentId))
  if (macs.size > 1) return 'Folders from two different computers can’t be used in one thread.'
  const computer = work.computer ?? { kind: 'cloud' as const }
  if (macFolders.length > 0 && (computer.kind !== 'mac' || !macs.has(computer.environmentId))) {
    return 'A folder on a computer can only be used by a thread that runs on that computer.'
  }
  if (computer.kind === 'mac' && work.folders.some((folder) => folder.source === 'github')) {
    return 'GitHub repositories are cloned in the cloud. Run the thread in the cloud to use one, or work in your own clone on this computer.'
  }
  for (const folder of work.folders) {
    if (folder.source === 'github' && !isValidRepository(folder.repository)) return 'That repository name isn’t valid.'
    if (folder.source === 'mac' && (!isFullLocalPath(folder.path) || folder.path.length > 1024)) return 'Folders on a computer need a full path.'
    if (folder.source === 'overlay' && (!folder.fileId || !folder.name.trim())) return 'That folder isn’t valid.'
  }
  return null
}

/** Picking a folder on a computer moves the thread there; picking the cloud drops folders that only exist on a computer. */
export function applyComputerChoice(work: ThreadWork, computer: ThreadComputer): ThreadWork {
  const folders = work.folders.filter((folder) => {
    if (folder.source === 'mac') return computer.kind === 'mac' && computer.environmentId === folder.environmentId
    if (folder.source === 'github') return computer.kind === 'cloud'
    return true
  })
  return { computer, folders }
}

export function applyFolderChoice(work: ThreadWork, folder: ThreadFolder | null): ThreadWork {
  if (!folder) return { ...work, folders: [] }
  const computer: ThreadComputer = folder.source === 'mac'
    ? { kind: 'mac', environmentId: folder.environmentId }
    : folder.source === 'github' ? { kind: 'cloud' } : work.computer ?? { kind: 'cloud' }
  return { computer, folders: [folder] }
}

/** Names never copied in either direction: dependencies, build output, git internals and secrets. */
const EXCLUDED_NAMES = new Set([
  'node_modules', '.git', '.next', '.turbo', '.venv', 'venv', '__pycache__', '.DS_Store', '.cache', 'dist', 'build',
])

export function isExcludedWorkPath(relativePath: string): boolean {
  return relativePath.split('/').some((segment) => EXCLUDED_NAMES.has(segment)
    || segment === '.env' || (segment.startsWith('.env.') && segment !== '.env.example'))
}

const THREAD_WORK_ERRORS: Readonly<Record<string, string>> = {
  AGENT_NOT_FOUND: 'This agent isn’t available to you.',
  THREAD_NOT_FOUND: 'This thread isn’t available to you.',
  THREAD_WORK_BUSY: 'Wait for the reply to finish, then change where the thread works.',
  THREAD_WORK_FOLDER_UNAVAILABLE: 'That folder isn’t available anymore.',
  THREAD_WORK_MAC_UNAVAILABLE: 'That computer isn’t connected to your account anymore.',
  THREAD_WORK_REPOSITORY_UNAVAILABLE: 'That GitHub connection was removed. Connect GitHub again.',
  THREAD_MOVED_TO_COMPUTER: 'This thread moved to your computer. Continue it there.',
  CLOUD_THREADS_NEED_PLAN: 'Cloud threads need a paid plan. On Free, threads run on your computer.',
  THREAD_MOVE_FOLDER_UNSYNCED: 'Sync this thread’s folder to Files first.',
}

/**
 * What to tell the person when choosing a thread's computer or folder is refused. Production Convex replaces an error's
 * message with "Server Error" and sends the refusal only as `data`, so read that first.
 */
export function threadWorkErrorText(error: unknown, fallback: string): string {
  const data = typeof error === 'object' && error !== null && 'data' in error ? error.data : undefined
  const reason = typeof data === 'string' ? data
    : error instanceof Error ? /ConvexError: ([^\n]+)/.exec(error.message)?.[1] : undefined
  if (!reason) return fallback
  return THREAD_WORK_ERRORS[reason.trim()] ?? (/^[A-Z_]+$/.test(reason.trim()) ? fallback : reason.trim())
}
