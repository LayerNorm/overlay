/** Where a task can go: a place in a column of the Board, or inside another task. Pure, so web and iPhone agree. */
import type { WorkItem, WorkStatus } from '@overlay/app-core'
import { checkParent, descendantsOf } from './graph'
import { sortByRank } from './query'
import { rankBetween } from './rank'

/** A rank that puts a task last in a column, as the server does when a task changes status. */
export function endRankOf(items: readonly WorkItem[], status: WorkStatus, excludeId?: string): string {
  const column = sortByRank(items.filter((item) => item.status === status && item.id !== excludeId))
  return rankBetween(column.at(-1)?.rank ?? null, null)
}

/**
 * Where a dropped task goes in a column: between `afterId` and `beforeId` (either may be absent), using the neighbours'
 * current ranks. The server computes its own rank from the live neighbours; this one only has to look right meanwhile.
 */
export function rankForDrop(items: readonly WorkItem[], args: { id: string; status: WorkStatus; afterId?: string | null; beforeId?: string | null }): string {
  const column = items.filter((item) => item.status === args.status && item.id !== args.id)
  const above = args.afterId ? column.find((item) => item.id === args.afterId) : undefined
  const below = args.beforeId ? column.find((item) => item.id === args.beforeId) : undefined
  if (!above && !below) return endRankOf(items, args.status, args.id)
  return rankBetween(above?.rank ?? null, below?.rank ?? null)
}

/** Which two tasks a dropped card lands between, in a column that does not contain the dropped card. */
export function neighborsForSlot(ordered: ReadonlyArray<{ id: string }>, slot: number): { afterId: string | null; beforeId: string | null } {
  const index = Math.max(0, Math.min(slot, ordered.length))
  return { afterId: ordered[index - 1]?.id ?? null, beforeId: ordered[index]?.id ?? null }
}

/**
 * The slot a card is dropped into: how many cards in the column sit above the pointer. `midpoints` are the vertical
 * centres of the cards already there (the dragged card excluded), top to bottom.
 */
export function slotFromPointer(midpoints: readonly number[], pointerY: number): number {
  let slot = 0
  for (const middle of midpoints) if (pointerY > middle) slot += 1
  return slot
}

/** The tasks `item` can sit inside: active, same scope, not itself or below it, and nested no deeper than the limit allows. */
export function eligibleParents(item: WorkItem, items: readonly WorkItem[]): WorkItem[] {
  const byId = new Map(items.map((other) => [other.id, other]))
  const childrenOf = (id: string) => items.filter((other) => other.parentId === id).map((other) => other.id)
  const parentOf = (id: string) => byId.get(id)?.parentId ?? null
  const below = new Set(descendantsOf(item.id, childrenOf))
  return items
    .filter((other) => other.id !== item.id && other.scope === item.scope && other.archivedAt === null && !below.has(other.id)
      && checkParent({ id: item.id, parentId: other.id, parentOf, childrenOf }).ok)
    .sort((a, b) => a.title.localeCompare(b.title))
}

/**
 * Every task that already waits on `id`, directly or through others. Waiting on one of them would make a loop, so they
 * are not offered.
 */
export function waitingOn(id: string, items: readonly Pick<WorkItem, 'id' | 'blockedBy'>[]): Set<string> {
  const after = new Map<string, string[]>()
  for (const item of items) for (const blocker of item.blockedBy) after.set(blocker, [...(after.get(blocker) ?? []), item.id])
  return new Set(descendantsOf(id, (task) => after.get(task) ?? []))
}
