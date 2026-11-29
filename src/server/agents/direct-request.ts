import type { AuthenticatedAppUser } from '@/server/auth/app-api-auth'
import type { ConversationMessageRow } from '@/server/conversations/ActConversationRepository'

/**
 * Marks a message the person sent themselves. Only a signed-in session proves that: API keys, internal services and
 * bare access tokens act as the person too. Never fails the message, including while Convex has no such function;
 * without the mark, agents just cannot use the person's browser for it.
 */
export async function markDirectRequest(input: {
  authType: AuthenticatedAppUser['authType']
  role: 'user' | 'assistant'
  mark: () => Promise<boolean>
  onError: (error: unknown) => void
}): Promise<void> {
  if (input.authType !== 'session' || input.role !== 'user') return
  try {
    await input.mark()
  } catch (error) {
    input.onError(error)
  }
}

type Trigger = Pick<ConversationMessageRow,
  'userId' | 'role' | 'authorKind' | 'authorPrincipalId' | 'importedAuthorName' | 'importedAuthorEmail' | 'sentDirectly' | 'deletedAt' | 'createdAt'>

/**
 * When the person made the request a run answers, or undefined unless they provably sent it themselves. A positive
 * rule: automations, tasks, agents' questions, Slack, outside apps, API keys, copied and imported messages are all
 * saved without the mark, and so is anything added later.
 */
export function directRequestAt(
  trigger: Trigger | undefined,
  person: { userId: string; principalId: string },
): number | undefined {
  if (!trigger || trigger.sentDirectly !== true || trigger.role !== 'user' || trigger.authorKind !== 'human'
    || trigger.userId !== person.userId || trigger.authorPrincipalId !== person.principalId
    || trigger.importedAuthorName || trigger.importedAuthorEmail || trigger.deletedAt !== undefined) return undefined
  return trigger.createdAt
}
