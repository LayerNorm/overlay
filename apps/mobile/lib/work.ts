import type { CreateWorkItemRequest, WorkItem, WorkPerson } from '@overlay/app-core'
import { validateWorkDates, validateWorkTitle, WORK_LIMITS } from '../../../src/shared/work/status'

import { assignedToViewer, needsViewer, type WorkViewer } from '../../../src/shared/work/query'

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
