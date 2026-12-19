import { agentScope } from '@/shared/agents/agent-scope'
import type { Doc } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { isPersonalChannel } from './personalChannels'

/**
 * The scope a thread works in. An agent thread takes its agent's scope; a personal channel is Personal; every other
 * room is Workspace. Only agents of that scope may join it (internal/develop/agent-to-agent.md, "Bringing agents in").
 */
export async function threadScope(
  ctx: Pick<QueryCtx | MutationCtx, 'db'>,
  conversation: Doc<'conversations'>,
): Promise<'personal' | 'workspace'> {
  if (conversation.agentId) {
    const owner = await ctx.db.query('workspaceAgentDefinitions')
      .withIndex('by_agentId', (q) => q.eq('agentId', conversation.agentId!)).unique()
    if (owner) return agentScope(owner)
  }
  return isPersonalChannel(conversation) ? 'personal' : 'workspace'
}

/**
 * Adds an agent to a thread so it can work there, or does nothing when it is already in it. The thread stays where it
 * is: nothing is created on the joining agent's side. Refuses an agent from the other scope, and another person's
 * personal agent.
 */
export async function ensureAgentInThread(
  ctx: MutationCtx,
  args: { conversation: Doc<'conversations'>; agent: Doc<'workspaceAgentDefinitions'>; agentPrincipal: Doc<'workspacePrincipals'> },
): Promise<'present' | 'added'> {
  const { conversation, agent, agentPrincipal } = args
  if (conversation.workspaceId !== agent.workspaceId || agent.archivedAt !== undefined || agent.deletedAt !== undefined) {
    throw new Error('AGENT_NOT_ELIGIBLE')
  }
  if ((conversation.conversationType ?? 'personal') === 'personal') throw new Error('COLLABORATION_CONVERSATION_REQUIRED')
  const existing = await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', (q) => q.eq('conversationId', conversation._id).eq('principalId', agentPrincipal.principalId))
    .unique()
  if (existing?.status === 'active') return 'present'
  const refusal = await agentJoinRefusal(ctx, { conversation, agent })
  if (refusal) throw new Error(refusal)
  const now = Date.now()
  if (existing) {
    await ctx.db.patch(existing._id, { status: 'active', updatedAt: now })
  } else {
    await ctx.db.insert('conversationParticipants', {
      conversationId: conversation._id,
      workspaceId: conversation.workspaceId!,
      principalId: agentPrincipal.principalId,
      principalType: 'agent',
      role: 'member',
      status: 'active',
      notificationLevel: 'all',
      joinedAt: now,
      updatedAt: now,
    })
  }
  return 'added'
}

/** Why an agent may not join a thread: it works in the other scope, or it is someone else's personal agent. */
export async function agentJoinRefusal(
  ctx: Pick<QueryCtx | MutationCtx, 'db'>,
  args: { conversation: Doc<'conversations'>; agent: Doc<'workspaceAgentDefinitions'> },
): Promise<'AGENT_OTHER_SCOPE' | 'PERSONAL_AGENT_NOT_YOURS' | null> {
  const { conversation, agent } = args
  const scope = agentScope(agent)
  if (scope !== await threadScope(ctx, conversation)) return 'AGENT_OTHER_SCOPE'
  if (scope === 'personal') {
    const ownsAgent = agent.agentRole === 'personal_chief'
      ? agent.chiefOwnerUserId === conversation.userId
      : agent.createdByPrincipalId === conversation.createdByPrincipalId
    if (!ownsAgent) return 'PERSONAL_AGENT_NOT_YOURS'
  }
  return null
}

/**
 * The thread a task continues in: one the person creating the task is in, in this workspace. Returns null when it is
 * gone, so the task then starts a thread of its own.
 */
export async function readableTaskThread(
  ctx: Pick<QueryCtx | MutationCtx, 'db'>,
  args: { workspaceId: string; principalId: string; threadId: string },
): Promise<Doc<'conversations'> | null> {
  const id = ctx.db.normalizeId('conversations', args.threadId)
  const conversation = id ? await ctx.db.get(id) : null
  if (!conversation || conversation.deletedAt || conversation.workspaceId !== args.workspaceId) return null
  if ((conversation.conversationType ?? 'personal') === 'personal') return null
  const participant = await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', (q) => q.eq('conversationId', conversation._id).eq('principalId', args.principalId))
    .unique()
  return participant?.status === 'active' ? conversation : null
}

/**
 * Why a task's agent may not continue in this thread. Only an agent thread takes new agents this way; a channel or a
 * people's DM keeps its own rules (a moderator adds people, a DM never grows), so there the agent must already be in
 * it. Within an agent thread the usual scope rules apply.
 */
export async function taskThreadRefusal(
  ctx: Pick<QueryCtx | MutationCtx, 'db'>,
  args: { conversation: Doc<'conversations'>; agent: Doc<'workspaceAgentDefinitions'>; agentPrincipalId: string },
): Promise<'thread_room' | 'thread_agent' | null> {
  const participant = await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', (q) => q.eq('conversationId', args.conversation._id).eq('principalId', args.agentPrincipalId))
    .unique()
  if (participant?.status === 'active') return null
  if (!args.conversation.agentId) return 'thread_room'
  return await agentJoinRefusal(ctx, args) ? 'thread_agent' : null
}

/**
 * Whether any other person is or was in the thread, so what is posted there is not theirs alone: someone who left a DM
 * can reopen it and read what was posted while they were away.
 */
export async function threadHasOtherPeople(
  ctx: Pick<QueryCtx | MutationCtx, 'db'>,
  args: { conversation: Doc<'conversations'>; principalId: string },
): Promise<boolean> {
  const everyone = await ctx.db.query('conversationParticipants')
    .withIndex('by_conversationId_principalId', (q) => q.eq('conversationId', args.conversation._id))
    .collect()
  return everyone.some((participant) => participant.principalType === 'human' && participant.principalId !== args.principalId)
}
