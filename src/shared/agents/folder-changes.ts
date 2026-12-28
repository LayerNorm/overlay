import { folderLabel, type ThreadComputer, type ThreadFolder } from './thread-work'

/**
 * The line in an agent thread where the person changed its folder or the computer it uses (internal/develop/thread-folders.md). A cloud thread
 * keeps its changes on the conversation, by time; a thread on a computer keeps each on the message before it
 * (`metadata.folderChange`). Names only: null is no folder.
 */
export type FolderChange = {
  from: string | null
  to: string | null
  /** Set when the computer changed too: "Cloud" or the computer's name. */
  place?: { from: string; to: string }
}
export type TimedFolderChange = FolderChange & { at: number }

export function folderChangeText({ from, to, place }: FolderChange): string {
  const folder = `Folder changed from ${from ?? 'no folder'} to ${to ?? 'no folder'}`
  if (!place) return folder
  const moved = `Moved from ${place.from} to ${place.to}`
  return from === to ? moved : `${moved} · ${folder}`
}

/** A change as a cloud thread keeps it. `computer` holds the names the computers had then. */
export type StoredWorkChange = {
  at: number
  from: ThreadFolder[]
  to: ThreadFolder[]
  computer?: { from: ThreadComputer; to: ThreadComputer; fromName: string; toName: string }
}

/** A cloud thread's saved changes, by name. */
export function namedFolderChanges(changes: readonly StoredWorkChange[] | undefined): TimedFolderChange[] {
  const name = (folders: ThreadFolder[]) => folders.map(folderLabel).join(', ') || null
  return (changes ?? []).map(({ at, from, to, computer }) => ({
    at, from: name(from), to: name(to), ...(computer ? { place: { from: computer.fromName, to: computer.toName } } : {}),
  }))
}

/** Changes with no message left between them are one, and a folder changed back is none. */
function joined(changes: readonly FolderChange[]): FolderChange | null {
  const first = changes[0]
  const last = changes.at(-1)
  if (!first || !last) return null
  const places = changes.flatMap(change => change.place ? [change.place] : [])
  const place = places.length ? { from: places[0]!.from, to: places.at(-1)!.to } : null
  const moved = place !== null && place.from !== place.to
  return first.from !== last.to || moved ? { from: first.from, to: last.to, ...(moved ? { place } : {}) } : null
}

/**
 * Which change to show before each message, and after the last one (`end`). A change made before the oldest loaded
 * message shows only when nothing older is left to load. Times decide, so a deleted message never takes a line along.
 */
export function placeFolderChanges(
  messages: ReadonlyArray<{ id: string; createdAt: number; pending?: boolean }>,
  changes: readonly TimedFolderChange[],
  hasOlder: boolean,
): { before: Map<string, FolderChange>; end: FolderChange | null } {
  const groups = new Map<number, FolderChange[]>()
  for (const change of changes) {
    // A message still being sent has this device's time, which can be behind the server's.
    const found = messages.findIndex(message => message.pending || message.createdAt > change.at)
    const index = found === -1 ? messages.length : found
    if (index === 0 && hasOlder) continue
    groups.set(index, [...groups.get(index) ?? [], change])
  }
  const before = new Map<string, FolderChange>()
  let end: FolderChange | null = null
  for (const [index, group] of groups) {
    const change = joined(group)
    if (!change) continue
    if (index === messages.length) end = change
    else before.set(messages[index]!.id, change)
  }
  return { before, end }
}

/** The change saved after a message of a thread on a computer, or null. `name` shortens the full paths it holds. */
export function savedFolderChange(message: { metadata?: unknown }, name: (folder: string) => string = folder => folder): FolderChange | null {
  const change = (message.metadata as { folderChange?: { from?: unknown; to?: unknown } } | null | undefined)?.folderChange
  if (!change || typeof change !== 'object') return null
  const folder = (value: unknown) => typeof value === 'string' && value ? name(value) : null
  return { from: folder(change.from), to: folder(change.to) }
}
