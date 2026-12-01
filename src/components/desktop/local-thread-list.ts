import type { LocalThread } from '@overlay/desktop-bridge'

/** Adds a page of threads, replacing older copies, newest first and by id within the same time, as the pages are. */
export function mergeLocalThreads(loaded: readonly LocalThread[], page: readonly LocalThread[]): LocalThread[] {
  const threads = new Map([...loaded, ...page].map(thread => [thread.id, thread]))
  return [...threads.values()].sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1))
}
