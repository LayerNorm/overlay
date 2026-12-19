import type {
  AddWorkCommentRequest,
  CreateWorkItemRequest,
  MoveWorkItemRequest,
  UpdateWorkItemRequest,
  WorkContextRef,
  WorkDoneWhen,
  WorkEmailStartRequest,
} from '@overlay/app-core'
import { parseResourceScope } from '@/shared/workspaces/resource-scope'
import { WORK_CONTEXT_TYPES, parseWorkPriority, parseWorkStatus } from '@/shared/work/status'

/** A request body the API refuses; carries the plain message to send back. */
export class WorkInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkInputError'
  }
}

type Body = Record<string, unknown>

function isBody(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(body: Body, key: string): string | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new WorkInputError(`${key} must be text.`)
  return value
}

/** A string, `null` to clear, or undefined to leave alone. */
function clearableText(body: Body, key: string): string | null | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') throw new WorkInputError(`${key} must be text or null.`)
  return value
}

function status(body: Body) {
  if (body.status === undefined) return undefined
  const parsed = parseWorkStatus(body.status)
  if (!parsed) throw new WorkInputError('status must be proposed, backlog, todo, progress, review or done.')
  return parsed
}

function priority(body: Body) {
  if (body.priority === undefined) return undefined
  const parsed = parseWorkPriority(body.priority)
  if (!parsed) throw new WorkInputError('priority must be 1, 2 or 3.')
  return parsed
}

function startOnEmail(body: Body): WorkEmailStartRequest | undefined {
  const value = body.startOnEmail
  if (value === undefined) return undefined
  if (!isBody(value)) throw new WorkInputError('startOnEmail must be an object.')
  if (value.every !== undefined && typeof value.every !== 'boolean') throw new WorkInputError('startOnEmail.every must be true or false.')
  if (value.days !== undefined && (typeof value.days !== 'number' || !Number.isInteger(value.days) || value.days < 1 || value.days > 90)) {
    throw new WorkInputError('startOnEmail.days must be a whole number from 1 to 90.')
  }
  return defined({
    connectionId: text(value, 'connectionId'),
    from: text(value, 'from'),
    subject: text(value, 'subject'),
    every: value.every as boolean | undefined,
    days: value.days as number | undefined,
  })
}

/** Epoch milliseconds, or `null` to clear when clearing is allowed. */
function startAt(body: Body, clearable: boolean): number | null | undefined {
  const value = body.startAt
  if (value === undefined) return undefined
  if (value === null && clearable) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new WorkInputError('startAt must be a time in milliseconds since 1970' + (clearable ? ', or null.' : '.'))
  }
  return value
}

function doneWhen(body: Body): WorkDoneWhen[] | undefined {
  if (body.doneWhen === undefined) return undefined
  if (!Array.isArray(body.doneWhen)) throw new WorkInputError('doneWhen must be a list.')
  return body.doneWhen.map((item) => {
    if (!isBody(item) || typeof item.text !== 'string' || (item.checked !== undefined && typeof item.checked !== 'boolean')) {
      throw new WorkInputError('Each doneWhen item needs text and an optional checked flag.')
    }
    return { text: item.text, checked: item.checked === true }
  })
}

function blockedBy(body: Body): string[] | undefined {
  if (body.blockedBy === undefined) return undefined
  if (!Array.isArray(body.blockedBy) || body.blockedBy.some((id) => typeof id !== 'string' || !id)) {
    throw new WorkInputError('blockedBy must be a list of task ids.')
  }
  return body.blockedBy as string[]
}

function contextRefs(body: Body): WorkContextRef[] | undefined {
  if (body.context === undefined) return undefined
  if (!Array.isArray(body.context)) throw new WorkInputError('context must be a list.')
  return body.context.map((item) => {
    if (!isBody(item) || typeof item.id !== 'string' || typeof item.label !== 'string'
      || !(WORK_CONTEXT_TYPES as readonly unknown[]).includes(item.type)) {
      throw new WorkInputError('Each context item needs a type (file, note, chat or link), an id and a label.')
    }
    return { type: item.type as WorkContextRef['type'], id: item.id, label: item.label }
  })
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

export function parseCreateWorkItem(body: unknown): CreateWorkItemRequest {
  if (!isBody(body)) throw new WorkInputError('Send a JSON body.')
  const title = text(body, 'title')
  if (title === undefined) throw new WorkInputError('title is required.')
  if (body.scope !== undefined && !parseResourceScope(body.scope)) throw new WorkInputError("scope must be 'personal' or 'workspace'.")
  if (body.blocked !== undefined && typeof body.blocked !== 'boolean') throw new WorkInputError('blocked must be true or false.')
  return defined({
    title,
    scope: parseResourceScope(body.scope),
    description: text(body, 'description'),
    status: status(body),
    blocked: body.blocked as boolean | undefined,
    priority: priority(body),
    assigneePrincipalId: text(body, 'assigneePrincipalId'),
    reviewerUserId: text(body, 'reviewerUserId'),
    startDate: text(body, 'startDate'),
    dueDate: text(body, 'dueDate'),
    startAt: startAt(body, false) ?? undefined,
    threadId: text(body, 'threadId'),
    startOnEmail: startOnEmail(body),
    proposalReason: text(body, 'proposalReason'),
    proposalConversationId: text(body, 'proposalConversationId'),
    parentId: text(body, 'parentId'),
    blockedBy: blockedBy(body),
    doneWhen: doneWhen(body),
    context: contextRefs(body),
  })
}

export function parseUpdateWorkItem(body: unknown): UpdateWorkItemRequest {
  if (!isBody(body)) throw new WorkInputError('Send a JSON body.')
  if (body.scope !== undefined && !parseResourceScope(body.scope)) throw new WorkInputError("scope must be 'personal' or 'workspace'.")
  if (body.expectedUpdatedAt !== undefined && (typeof body.expectedUpdatedAt !== 'number' || !Number.isSafeInteger(body.expectedUpdatedAt) || body.expectedUpdatedAt < 0)) {
    throw new WorkInputError('expectedUpdatedAt must be a nonnegative integer.')
  }
  if (body.blocked !== undefined && typeof body.blocked !== 'boolean') throw new WorkInputError('blocked must be true or false.')
  return defined({
    expectedUpdatedAt: body.expectedUpdatedAt as number | undefined,
    scope: parseResourceScope(body.scope),
    title: text(body, 'title'),
    description: clearableText(body, 'description'),
    status: status(body),
    blocked: body.blocked as boolean | undefined,
    priority: priority(body),
    assigneePrincipalId: clearableText(body, 'assigneePrincipalId'),
    reviewerUserId: clearableText(body, 'reviewerUserId'),
    startDate: clearableText(body, 'startDate'),
    dueDate: clearableText(body, 'dueDate'),
    startAt: startAt(body, true),
    parentId: clearableText(body, 'parentId'),
    blockedBy: blockedBy(body),
    doneWhen: doneWhen(body),
    context: contextRefs(body),
  })
}

export function parseMoveWorkItem(body: unknown): MoveWorkItemRequest {
  if (!isBody(body)) throw new WorkInputError('Send a JSON body.')
  return defined({
    status: status(body),
    afterId: clearableText(body, 'afterId'),
    beforeId: clearableText(body, 'beforeId'),
  })
}

export function parseAddWorkComment(body: unknown): AddWorkCommentRequest {
  if (!isBody(body)) throw new WorkInputError('Send a JSON body.')
  const comment = text(body, 'body')
  if (comment === undefined) throw new WorkInputError('body is required.')
  return { body: comment }
}
