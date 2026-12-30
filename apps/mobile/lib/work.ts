import type { CreateWorkItemRequest, WorkItem, WorkPerson, WorkStatus } from '@overlay/app-core'
import { validateWorkDates, validateWorkTitle, WORK_LIMITS } from '../../../src/shared/work/status'

import { addDays, dayOfWeek, formatWorkDate, startOfWeek } from '../../../src/shared/work/dates'
import { assignedToViewer, needsViewer, reviewerOf, sortByRank, type WorkViewer } from '../../../src/shared/work/query'
import { rankBetween } from '../../../src/shared/work/rank'

export { filterWork, groupByStatus } from '../../../src/shared/work/query'
export type { WorkFilter } from '../../../src/shared/work/query'

/**
 * iPhone shows two filters, not web's three: Needs you folds in what web's
 * "Assigned to me" lists and your own unassigned tasks, as long as they are open.
 */
export type MobileWorkFilter = 'needs-you' | 'all'

export function needsYouOnMobile(item: WorkItem, viewer: WorkViewer): boolean {
  if (needsViewer(item, viewer)) return true
  if (item.archivedAt !== null || item.status === 'done') return false
  // A task you made and gave to nobody is yours to do.
  return assignedToViewer(item, viewer) || (!item.assigneePrincipalId && item.status !== 'proposed' && item.createdBy === viewer.userId)
}

export function filterMobileWork(items: readonly WorkItem[], filter: MobileWorkFilter, viewer: WorkViewer): WorkItem[] {
  return filter === 'all' ? [...items] : items.filter((item) => needsYouOnMobile(item, viewer))
}

/** What needs you, apart: an agent's ideas and finished work wait for an answer; the rest is yours to do. */
export function splitNeedsYou(items: readonly WorkItem[], viewer: WorkViewer): { proposals: WorkItem[]; reviews: WorkItem[]; yours: WorkItem[] } {
  const open = sortByRank(filterMobileWork(items, 'needs-you', viewer))
  const answers = (item: WorkItem) => reviewerOf(item) === viewer.userId
  const proposals = open.filter((item) => item.status === 'proposed' && answers(item))
  const reviews = open.filter((item) => item.status === 'review' && answers(item))
  return { proposals, reviews, yours: open.filter((item) => !proposals.includes(item) && !reviews.includes(item)) }
}

/** Where a task lands when it moves to the end or the top of a status, and the rank that shows it there at once. */
export function placeInStatus(items: readonly WorkItem[], item: WorkItem, status: WorkStatus, edge: 'top' | 'end') {
  const column = sortByRank(items.filter((task) => task.id !== item.id && task.status === status))
  const after = edge === 'end' ? column.at(-1) : undefined
  const before = edge === 'top' ? column[0] : undefined
  return { move: { status, afterId: after?.id ?? null, beforeId: before?.id ?? null }, rank: rankBetween(after?.rank, before?.rank) }
}

/** The move that puts a task back exactly where it is now. */
export function placeBack(items: readonly WorkItem[], item: WorkItem) {
  const column = sortByRank(items.filter((task) => task.status === item.status))
  const at = column.findIndex((task) => task.id === item.id)
  return { status: item.status, afterId: column[at - 1]?.id ?? null, beforeId: column[at + 1]?.id ?? null }
}

/** The days offered for a task with one tap. Days that fall together show once, under the nearest name. */
export function quickDates(today: string): { label: string; date: string }[] {
  const friday = addDays(startOfWeek(today), 4)
  const days = [
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: addDays(today, 1) },
    ...(friday > today ? [{ label: 'Friday', date: friday }] : []),
    { label: 'Next week', date: addDays(startOfWeek(today), 7) },
  ]
  return days.filter((day, index) => days.findIndex((other) => other.date === day.date) === index)
}

/** "Today", "Friday" for the coming days, then the date. */
export function dueLabel(date: string, today: string): string {
  if (date === today) return 'Today'
  if (date === addDays(today, 1)) return 'Tomorrow'
  if (date === addDays(today, -1)) return 'Yesterday'
  if (date > today && date < addDays(today, 7)) return WEEKDAYS[dayOfWeek(date)]!
  return formatWorkDate(date, today)
}
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** A new due day. A task can't start after it is due, so a later start moves with it. */
export function dueOn(item: Pick<WorkItem, 'startDate'>, dueDate: string | null): { dueDate: string | null; startDate: string | null } {
  return { dueDate, startDate: dueDate && item.startDate && item.startDate > dueDate ? dueDate : item.startDate }
}
export { WORK_STATUS_LABELS, WORK_STATUSES } from '../../../src/shared/work/status'
export { formatWorkDate, toWorkDate, addDays } from '../../../src/shared/work/dates'
export {
  actorName,
  describeEvent,
  commentBody,
  formatAgo,
  indexPeople,
} from '../../../src/shared/work/activity'
export { canWorkOnItem } from '../../../src/shared/work/permissions'

export function availableWorkPeople(
  people: readonly WorkPerson[],
  scope: 'personal' | 'workspace',
  principalId: string,
) {
  return people.filter((person) =>
    person.type === 'human'
      ? scope !== 'personal' || person.principalId === principalId
      : scope !== 'workspace' || person.agentVisibility !== 'creator',
  )
}

export function workRequest(
  text: string,
  input: Omit<CreateWorkItemRequest, 'title'>,
): CreateWorkItemRequest {
  const [first, ...lines] = text.replace(/\r\n?/g, '\n').split('\n')
  const title = first.trim()
  const description = lines.join('\n').trim()
  const error = validateWorkTitle(title) || validateWorkDates(input.startDate, input.dueDate)
  if (error) throw new Error(error)
  if (description.length > WORK_LIMITS.description)
    throw new Error(`Descriptions can be up to ${WORK_LIMITS.description} characters.`)
  return { ...input, title, ...(description ? { description } : {}) }
}

export function dependencyChoices(items: readonly WorkItem[], currentId?: string) {
  return items.filter((item) => item.archivedAt === null && item.id !== currentId)
}

/** `YYYY-MM-DD` to a local date at noon, so time zones can't shift the day. */
export function fromWorkDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}

/** Add or remove a dependency; null when adding would pass the 50-task limit. */
export function toggleDependency(values: readonly string[], id: string): string[] | null {
  if (values.includes(id)) return values.filter((value) => value !== id)
  return values.length < 50 ? [...values, id] : null
}
