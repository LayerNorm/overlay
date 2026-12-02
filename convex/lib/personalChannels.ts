import type { Doc } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'

/**
 * A personal channel lives in its creator's Personal mode (internal/develop/workspace-and-personal.md): its creator is
 * its only person, so agents there get personal reach (`isSharedRoom` counts one person as private). Everything that
 * adds a participant goes through this check, because a second person would see that personal context.
 */
export function isPersonalChannel(conversation: Pick<Doc<'conversations'>, 'conversationType' | 'scope'> | null | undefined) {
  return conversation?.conversationType === 'channel' && conversation.scope === 'personal'
}

/**
 * Refuses anyone a personal channel may not hold: every other person, and another person's chief or creator-only
 * agent. The creator's own agents, their Personal Chief and workspace agents may join.
 */
export async function assertPersonalChannelPrincipal(
  ctx: Pick<QueryCtx | MutationCtx, 'db'>,
  args: { actor: Pick<Doc<'workspacePrincipals'>, 'principalId' | 'userId'>; principal: Doc<'workspacePrincipals'> },
) {
  const { actor, principal } = args
  if (principal.principalId === actor.principalId) return
  if (principal.type !== 'agent' || !principal.agentId) throw new Error('PERSONAL_CHANNEL_ONE_PERSON')
  if (principal.archivedAt) throw new Error('Participant is not eligible')
  const agentId = principal.agentId
  const agent = await ctx.db.query('workspaceAgentDefinitions')
    .withIndex('by_agentId', (q) => q.eq('agentId', agentId)).unique()
  if (!agent || agent.deletedAt || agent.archivedAt) throw new Error('Participant is not eligible')
  if (agent.agentRole === 'personal_chief' && agent.chiefOwnerUserId !== actor.userId) {
    throw new Error('PERSONAL_AGENT_NOT_YOURS')
  }
  if (agent.visibility === 'creator' && agent.createdByPrincipalId !== actor.principalId) {
    throw new Error('PERSONAL_AGENT_NOT_YOURS')
  }
}
