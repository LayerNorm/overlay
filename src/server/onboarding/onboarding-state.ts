import 'server-only'

import {
  OnboardingRunIdSchema,
  OnboardingWorkspaceContextSchema,
  onboardingSteps,
  type OnboardingProfile,
  type OnboardingReply,
  type OnboardingSession,
} from '@/shared/onboarding/session'

type Outbox = { clientNonce: string; content: string; kind: 'user' | 'assistant' }
export type StoredState = { version: 1; userId: string; session: OnboardingSession; outbox: Outbox[] }

/** Saved onboarding state is read back only when every field has the expected shape. */
export function isValidState(value: unknown, userId: string): value is StoredState {
  if (!isExactKeys(value, ['version', 'userId', 'session', 'outbox'])) return false
  const state = value as Record<string, unknown>
  return state.version === 1 &&
    state.userId === userId &&
    isValidOnboardingSession(state.session) &&
    isValidOutbox(state.outbox)
}

function isValidOnboardingSession(value: unknown): value is OnboardingSession {
  if (!isObjectRecord(value)) return false
  const session = value as Record<string, unknown>
  const sessionKeys = ['version', 'runId', 'revision', 'workspaceId', 'conversationId', 'agentId', 'agentPrincipalId', 'step', 'profile', 'aiEnabled', 'reply', 'employees', 'suggestions', 'createdAgentIds']
  const optionalKeys = ['flowVersion', 'member', 'taskId', 'taskDraft', 'workspaceContext', 'taskAgentId', 'taskAgentPrincipalId', 'taskConversationId', 'taskReady'].filter((key) => Object.hasOwn(session, key))
  if (!isExactKeys(value, [...sessionKeys, ...optionalKeys])) return false
  if (session.flowVersion !== undefined && ![2, 3, 4].includes(session.flowVersion as number)) return false
  if (session.member !== undefined && typeof session.member !== 'boolean') return false
  if (session.workspaceContext !== undefined && !OnboardingWorkspaceContextSchema.safeParse(session.workspaceContext).success) return false
  if (session.version !== 1
    || !OnboardingRunIdSchema.safeParse(session.runId).success
    || !Number.isInteger(session.revision)
    || (session.revision as number) < 1
    || !onboardingSteps.some((step) => step === session.step)
    || !boundedString(session.workspaceId, 1, 200)
    || !boundedString(session.conversationId, 1, 200)
    || !boundedString(session.agentId, 1, 200)
    || !boundedString(session.agentPrincipalId, 1, 200)
    || typeof session.aiEnabled !== 'boolean'
    || !Array.isArray(session.employees)
    || !Array.isArray(session.suggestions)
    || !Array.isArray(session.createdAgentIds)) return false
  return isValidProfile(session.profile) &&
    isValidStoredReply(session.reply) &&
    isValidSessionCollections(session) &&
    isValidOnboardingTask(session)
}

function isValidOnboardingTask(session: Record<string, unknown>): boolean {
  if (session.taskDraft !== undefined && !boundedString(session.taskDraft, 1, 3000)) return false
  if (session.taskReady !== undefined && typeof session.taskReady !== 'boolean') return false
  if (['taskAgentId', 'taskAgentPrincipalId', 'taskConversationId']
    .some((key) => session[key] !== undefined && !boundedString(session[key], 1, 200))) return false
  return session.taskId === undefined
    ? session.step !== 'complete'
    : boundedString(session.taskId, 1, 200)
}

function isValidProfile(value: unknown): value is OnboardingProfile {
  if (!isObjectRecord(value) || !isExactKeys(value, ['name', 'about', 'daily', ...['team', 'website', 'heardFrom'].filter((key) => Object.hasOwn(value, key))])) return false
  const profile = value as Record<string, unknown>
  return boundedString(profile.name, 0, 200) &&
    boundedString(profile.about, 0, 3000) &&
    boundedString(profile.daily, 0, 3000) &&
    (profile.team === undefined || boundedString(profile.team, 0, 3000)) &&
    (profile.website === undefined || boundedString(profile.website, 0, 3000)) &&
    (profile.heardFrom === undefined || boundedString(profile.heardFrom, 0, 200))
}

function isValidStoredReply(value: unknown): value is OnboardingReply {
  if (!isValidReply(value)) return false
  const reply = value as Record<string, unknown>
  const replyKeys = ['message', 'mode', ...(Object.hasOwn(reply, 'employees') ? ['employees'] : []), ...(Object.hasOwn(reply, 'suggestions') ? ['suggestions'] : [])]
  return isExactKeys(reply, replyKeys)
}

function isValidSessionCollections(session: Record<string, unknown>): boolean {
  return Array.isArray(session.employees) &&
    Array.isArray(session.suggestions) &&
    Array.isArray(session.createdAgentIds) &&
    !session.employees.some((employee) => !isValidEmployee(employee)) &&
    !session.suggestions.some((suggestion) => !boundedString(suggestion, 1, 3000)) &&
    !session.createdAgentIds.some((id) => !boundedString(id, 1, 200))
}

function isValidOutbox(value: unknown): value is Outbox[] {
  if (!Array.isArray(value) || value.length > 2) return false
  return value.every((message) => {
    if (!isExactKeys(message, ['clientNonce', 'content', 'kind'])) return false
    const record = message as Record<string, unknown>
    return boundedString(record.clientNonce, 1, 500) &&
      boundedString(record.content, 1, 8000) &&
      ['user', 'assistant'].includes(String(record.kind))
  })
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function isValidReply(value: unknown): value is OnboardingReply {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const reply = value as Record<string, unknown>
  if (!['prepared', 'live'].includes(String(reply.mode)) || !boundedString(reply.message, 1, 8000) || !reply.message.trim()) return false
  if (Object.keys(reply).some((key) => !['message', 'mode', 'employees', 'suggestions'].includes(key))) return false
  if (reply.employees !== undefined && (!Array.isArray(reply.employees) || reply.employees.length > 20 || reply.employees.some((employee) => !isValidEmployee(employee)))) return false
  if (reply.suggestions !== undefined && (!Array.isArray(reply.suggestions) || reply.suggestions.length > 20 || reply.suggestions.some((suggestion) => !boundedString(suggestion, 1, 3000)))) return false
  return true
}

function isValidEmployee(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !isExactKeys(value, ['name', 'role'])) return false
  const employee = value as Record<string, unknown>
  return boundedString(employee.name, 1, 200) && boundedString(employee.role, 1, 1000)
}

function boundedString(value: unknown, minLength: number, maxLength: number): value is string {
  return typeof value === 'string' && value.length >= minLength && value.length <= maxLength
}

function isExactKeys(value: unknown, allowed: string[]): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return keys.length === allowed.length && keys.every((key) => allowed.includes(key))
}
