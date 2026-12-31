import type { UpdateWorkItemRequest, WorkItem, WorkStatus } from '@overlay/app-core'
import { neighborsForSlot } from '@/shared/work/placement'

export { eligibleParents, endRankOf, neighborsForSlot, rankForDrop, slotFromPointer } from '@/shared/work/placement'

/**
 * Local (optimistic) edits to the task list. The server stays the authority: every change is replaced by the
 * server's version when it answers, or rolled back if it refuses.
 */

/** Applies a patch the way the server will, so the screen can move before the answer arrives. */
export function applyItemPatch(item: WorkItem, patch: UpdateWorkItemRequest, options: { now: number; endRank?: string }): WorkItem {
  const next: WorkItem = { ...item, updatedAt: options.now }
  if (patch.title !== undefined) next.title = patch.title.trim()
  if (patch.description !== undefined) next.description = patch.description
  if (patch.status !== undefined && patch.status !== item.status) {
    next.status = patch.status
    if (options.endRank) next.rank = options.endRank
  }
  if (patch.blocked !== undefined) next.blocked = patch.blocked
  if (patch.priority !== undefined) next.priority = patch.priority
  if (patch.assigneePrincipalId !== undefined) next.assigneePrincipalId = patch.assigneePrincipalId
  if (patch.reviewerUserId !== undefined) next.reviewerUserId = patch.reviewerUserId
  if (patch.startDate !== undefined) next.startDate = patch.startDate
  if (patch.dueDate !== undefined) next.dueDate = patch.dueDate
  if (patch.parentId !== undefined) next.parentId = patch.parentId
  if (patch.blockedBy !== undefined) next.blockedBy = patch.blockedBy
  if (patch.doneWhen !== undefined) next.doneWhen = patch.doneWhen
  if (patch.context !== undefined) next.context = patch.context
  return next
}

/** Replaces the task with the same id, or adds it. */
export function upsertItem(items: readonly WorkItem[], item: WorkItem): WorkItem[] {
  const index = items.findIndex((existing) => existing.id === item.id)
  if (index < 0) return [...items, item]
  const next = [...items]
  next[index] = item
  return next
}

export function removeItem(items: readonly WorkItem[], id: string): WorkItem[] {
  return items.filter((item) => item.id !== id)
}

/** Initials for an avatar: first letters of up to two words. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const letters = words.length === 1 ? words[0]!.slice(0, 1) : `${words[0]!.slice(0, 1)}${words.at(-1)!.slice(0, 1)}`
  return letters.toUpperCase()
}

export type BoardMove = { id: string; status: WorkStatus; afterId: string | null; beforeId: string | null; position: number }

/**
 * A keyboard move for the card `id`: up or down within its column, or left or right to the next status (landing at the
 * same height, or the end of a shorter column). Null when there is nowhere to go.
 */
export function keyboardMove(
  columns: ReadonlyArray<{ status: WorkStatus; items: ReadonlyArray<{ id: string }> }>,
  id: string,
  direction: 'up' | 'down' | 'left' | 'right',
): BoardMove | null {
  const columnIndex = columns.findIndex((column) => column.items.some((item) => item.id === id))
  if (columnIndex < 0) return null
  const column = columns[columnIndex]!
  const index = column.items.findIndex((item) => item.id === id)
  const others = column.items.filter((item) => item.id !== id)
  if (direction === 'up' || direction === 'down') {
    const slot = direction === 'up' ? index - 1 : index + 1
    if (slot < 0 || slot > others.length) return null
    return { id, status: column.status, ...neighborsForSlot(others, slot), position: slot }
  }
  const target = columns[columnIndex + (direction === 'left' ? -1 : 1)]
  if (!target) return null
  const slot = Math.min(index, target.items.length)
  return { id, status: target.status, ...neighborsForSlot(target.items, slot), position: slot }
}

