import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { api, convexWorkspaceId, mutateConvex, queryConvex, subscribeConvex, type Id } from './convexClient'
import { getRequestWorkspaceId } from './appApi'
import { getCurrentMode, getWorkspaceModeAvailable } from './modeState'
import { tierHasWorkspaceScope } from '../../../src/shared/billing/billing-pricing'

export type PersonalTurn = Omit<FunctionArgs<typeof api.chat.personal.submit>, 'workspaceId'>
export type PersonalRun = NonNullable<FunctionReturnType<typeof api.chat.personal.getExecution>>['run']

export async function submitPersonalTurn(turn: PersonalTurn, workspaceId = convexWorkspaceId(), signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
  if (getRequestWorkspaceId() !== workspaceId) throw new Error('Workspace changed. Reopen this chat.')
  // A new chat belongs to the mode it is started in; the server ignores scope for existing chats.
  // A message sent before the plan has loaded checks it first: without Teams, a workspace chat is refused.
  const scope = getCurrentMode() === 'workspace' && getWorkspaceModeAvailable() === null
    && !tierHasWorkspaceScope(await queryConvex(api.billing.planTier.forWorkspace, { workspaceId }) ?? 'unlimited')
    ? 'personal' : getCurrentMode()
  const result = await mutateConvex(api.chat.personal.submit, { scope, ...turn, workspaceId })
  if (signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
  if (getRequestWorkspaceId() !== workspaceId) throw new Error('Workspace changed. Reopen this chat.')
  return result
}

export function watchPersonalExecution(workspaceId: string, conversationId: string, onValue: (run: PersonalRun) => void, onError: (error: unknown) => void) {
  return subscribeConvex(api.chat.personal.getExecution, { workspaceId, conversationId: conversationId as Id<'conversations'> }, value => onValue(value?.run ?? null), onError)
}

/** A new chat with everything up to and including this turn. */
export async function branchPersonalChat(conversationId: string, turnId: string, clientId: string): Promise<string> {
  return mutateConvex(api.chat.personal.branch, {
    workspaceId: convexWorkspaceId(), conversationId: conversationId as Id<'conversations'>, turnId, clientId,
  })
}

/** Removes a question and every answer to it, for good. */
export async function deletePersonalTurn(conversationId: string, turnId: string): Promise<void> {
  await mutateConvex(api.chat.personal.deleteTurn, {
    workspaceId: convexWorkspaceId(), conversationId: conversationId as Id<'conversations'>, turnId,
  })
}
