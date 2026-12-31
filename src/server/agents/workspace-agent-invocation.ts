import 'server-only'
import { addressedPrincipalIds } from '@/shared/mentions/principal-mentions'
import { agentReplyTurnId } from '@/shared/agents/thread-message'
import { HARNESS_CONTROL_TOOLS } from '@overlay/agent-runtime/harness-store'
import { includedItemsOfMessage } from '@/shared/agents/included-items'

import { nativeAgentModelId } from '@/shared/agents/agent-model'
import { getOverlayServerContext } from '@/server/bootstrap'
import { logger } from '@/server/observability/logger'
import type { ConversationCollaborationRepository } from '@/server/conversations/ConversationCollaborationRepository'
import { resolveMentionFirstInvocations, resolveInvocableAgents } from './mention-policy'
import { agentInstructions } from '@layernorm/overlay-agent-bridge-protocol'

/**
 * Each mentioned agent gets its own durable run, so an uncapped mass-mention
 * is a cost amplifier.
 */
const MAX_AGENTS_PER_MESSAGE = 20

export const WORKSPACE_AGENT_INVOCATION_REASON_CODES = [
  'room_access_denied',
  'not_a_collaboration_room',
  'no_agent_participant',
  'not_entitled',
  'hosted_runtime_retired',
  'usage_limited',
  'model_failed',
  'empty_response',
] as const

export type WorkspaceAgentInvocationReasonCode =
  typeof WORKSPACE_AGENT_INVOCATION_REASON_CODES[number]

const USER_SAFE_MESSAGES: Record<WorkspaceAgentInvocationReasonCode, string> = {
  room_access_denied: 'You do not have access to this conversation.',
  not_a_collaboration_room: 'Agents can only be mentioned in collaboration rooms.',
  no_agent_participant: 'No available agent participant could be resolved.',
  not_entitled: 'This agent is not available on your current plan.',
  hosted_runtime_retired: 'This hosted Overlay Cloud runtime is retired. Connect a user-owned Agent Host to continue.',
  usage_limited: 'Agent usage is temporarily limited. Try again later.',
  model_failed: 'The agent could not generate a reply. Try again.',
  empty_response: 'The agent returned an empty response. Try again.',
}

export class WorkspaceAgentInvocationError extends Error {
  constructor(
    readonly reasonCode: WorkspaceAgentInvocationReasonCode,
    message = USER_SAFE_MESSAGES[reasonCode],
  ) {
    super(message)
    this.name = 'WorkspaceAgentInvocationError'
  }
}

export function agentModelAttempts(modelId: string): string[] {
  return [modelId]
}

async function loadAccessibleConversation(args: {
  actorUserId: string
  conversationId: string
  workspaceId: string
  collaboration: ConversationCollaborationRepository
  /** Unset while deciding whether a message can be sent, before it is saved. */
  messageId?: string
}): Promise<NonNullable<
  Awaited<ReturnType<ConversationCollaborationRepository['getAccessibleConversation']>>
>> {
  try {
    const conversation = await args.collaboration.getAccessibleConversation({
      actorUserId: args.actorUserId,
      conversationId: args.conversationId,
      workspaceId: args.workspaceId,
    })
    if (conversation) return conversation
    logger.warn('[workspace-agent] room access denied', {
      conversationId: args.conversationId,
      reason: 'room_access_denied',
      workspaceId: args.workspaceId,
    })
  } catch (error) {
    logger.error('[workspace-agent] room access denied', {
      conversationId: args.conversationId,
      error,
      messageId: args.messageId,
      reason: 'room_access_denied',
      workspaceId: args.workspaceId,
    })
  }
  throw new WorkspaceAgentInvocationError('room_access_denied')
}

/** One agent that owes a reply to one human message. */
export type WorkspaceAgentInvocation = {
  agentId: string
  agentName: string
  agentPrincipalId: string
  /** Standing instructions. */
  instructions?: string
  /** Idempotency key for this (message, agent) pair. */
  invocationNonce: string
  modelId: string
  effort?: string
  turnId: string
  /** `mcp` for an outside agent: its message is queued for it to collect instead of starting a run. */
  harness?: string
  /** Set once an outside agent's message is queued: whether it is connected to collect it now. */
  availability?: 'online' | 'away'
}


/**
 * Who and what a room turn is about. Loaded fresh rather than threaded through
 * from the request that triggered it: a durable turn can start long after that
 * request is gone, and the room may have moved on. Every step checks access
 * with this, so it reads only the triggering message; a turn's history is
 * loaded once, by `loadAgentRoomHistory`.
 */
export async function loadRoomTurnContext(args: {
  actorUserId: string
  conversationId: string
  messageId: string
  workspaceId: string
}) {
  const server = getOverlayServerContext()
  const collaboration = server.appData.repositories.conversationCollaboration
  const [conversation, participants, [triggeringMessage], directory] = await Promise.all([
    loadAccessibleConversation({
    actorUserId: args.actorUserId,
    collaboration,
    conversationId: args.conversationId,
    messageId: args.messageId,
    workspaceId: args.workspaceId,
    }),
    collaboration.listParticipants({
      actorUserId: args.actorUserId, conversationId: args.conversationId, workspaceId: args.workspaceId,
    }),
    collaboration.listMessages({
      actorUserId: args.actorUserId,
      conversationId: args.conversationId,
      limit: 1,
      messageId: args.messageId,
      workspaceId: args.workspaceId,
    }),
    server.workspaceAgentService.list({ actorUserId: args.actorUserId, workspaceId: args.workspaceId }),
  ])
  const conversationType = conversation.conversationType ?? 'personal'
  if (conversationType === 'personal') {
    logger.warn('[workspace-agent] room is not a collaboration room', {
      conversationId: args.conversationId,
      reason: 'not_a_collaboration_room',
      workspaceId: args.workspaceId,
    })
    throw new WorkspaceAgentInvocationError('not_a_collaboration_room')
  }
  const includedItems = includedItemsOfMessage(triggeringMessage)
  const latestUserText = triggeringMessage?.content ?? ''
  return {
    collaboration,
    conversation,
    conversationType,
    directory,
    includedItems,
    latestUserText,
    participants,
    server,
    triggeringMessage,
  }
}

/** An agent a message asks for a reply, known before the message is saved. */
export type AddressedAgent = Omit<WorkspaceAgentInvocation, 'invocationNonce' | 'turnId' | 'availability'>

export type AddressedAgentsArgs = {
  actorUserId: string
  conversationId: string
  mentionedPrincipalIds?: string[]
  /** The message's text, when a person wrote it: how it opens decides who it is for (`addressedPrincipalIds`). */
  personText?: string
  threadRootMessageId?: string
  workspaceId: string
}

export function agentInvocationFor(agent: AddressedAgent, messageId: string): WorkspaceAgentInvocation {
  return {
    ...agent,
    invocationNonce: `agent:${messageId}:${agent.agentId}`,
    turnId: agentReplyTurnId(messageId, agent.agentId),
  }
}

export async function resolveWorkspaceAgentInvocations(
  args: AddressedAgentsArgs & { messageId: string },
): Promise<WorkspaceAgentInvocation[]> {
  return (await resolveAddressedAgents(args)).map((agent) => agentInvocationFor(agent, args.messageId))
}

/**
 * Which agents owe a reply to a human message, in the order they should run.
 *
 * Split out from execution so the trigger can open a durable run per agent and
 * return, rather than holding a request open for the length of every turn.
 * Agents that already replied to this message are omitted, so a duplicate
 * trigger resolves to nothing rather than answering twice.
 */
export async function resolveAddressedAgents(args: AddressedAgentsArgs): Promise<AddressedAgent[]> {
  const server = getOverlayServerContext()
  const collaboration = server.appData.repositories.conversationCollaboration
  const conversation = await loadAccessibleConversation({
    actorUserId: args.actorUserId,
    collaboration,
    conversationId: args.conversationId,
    workspaceId: args.workspaceId,
  })
  const conversationType = conversation.conversationType ?? 'personal'
  if (conversationType === 'personal') {
    throw new WorkspaceAgentInvocationError('not_a_collaboration_room')
  }
  // Deliberately lighter than a turn's own load: this runs on the send path for
  // every room message, including the great majority that address no agent at
  // all. Only a thread reply needs a message read, and only its root.
  const [participants, directory, threadRoot] = await Promise.all([
    collaboration.listParticipants({
      actorUserId: args.actorUserId,
      conversationId: args.conversationId,
      workspaceId: args.workspaceId,
    }),
    server.workspaceAgentService.list({
      actorUserId: args.actorUserId,
      workspaceId: args.workspaceId,
    }),
    args.threadRootMessageId
      ? collaboration.listMessages({
          actorUserId: args.actorUserId,
          conversationId: args.conversationId,
          limit: 1,
          messageId: args.threadRootMessageId,
          workspaceId: args.workspaceId,
        }).then((rows) => rows[0])
      : Promise.resolve(undefined),
  ])
  const principalIds = resolveMentionFirstInvocations({
    authorKind: 'human',
    conversationType,
    participants: participants.map((participant) => ({
      principalId: participant.principalId,
      principalType: participant.principalType,
    })),
    mentionedPrincipalIds: args.mentionedPrincipalIds,
    repliedToAgentPrincipalId: threadRoot?.authorKind === 'agent'
      ? threadRoot.authorPrincipalId
      : undefined,
    threadAgentPrincipalId: conversation.agentId
      ? directory.agents.find((agent) => agent.id === conversation.agentId)?.principalId
      : undefined,
    // An agent's live name and the name it joined under both count, since either can be in the text.
    ...(args.personText !== undefined ? { addressedPrincipalIds: addressedPrincipalIds(args.personText, [
      ...directory.agents.map((agent) => ({ principalId: agent.principalId, displayName: agent.name })),
      ...participants.map(({ principalId, displayName }) => ({ principalId, displayName })),
    ]) } : {}),
  })
  if (principalIds.length === 0) {
    logger.warn('[workspace-agent] no agent participant resolved', {
      conversationId: args.conversationId,
      reason: 'no_agent_participant',
      workspaceId: args.workspaceId,
    })
    throw new WorkspaceAgentInvocationError('no_agent_participant')
  }
  // Cap the number of agents that can be invoked per message to prevent
  // cost amplification from mass-mentioning agents. Each agent gets its own
  // run, so without a cap a user could mention many agents and consume
  // significant tokens in a single message.
  if (principalIds.length > MAX_AGENTS_PER_MESSAGE) {
    logger.warn('[workspace-agent] too many agents mentioned, capping', {
      conversationId: args.conversationId,
      count: principalIds.length,
      limit: MAX_AGENTS_PER_MESSAGE,
      workspaceId: args.workspaceId,
    })
  }
  // `directory` holds only agents visible to the triggering actor
  // (WorkspaceAgentService.list filters out creator-only agents anyone else
  // created), so a candidate missing here is either archived or invisible:
  // mentioning it behaves as if the mention had targeted a non-agent, with
  // no error reaching the room that could disclose its existence. This also
  // covers pre-existing DMs after an Everyone → Only me flip, because the
  // directory is read fresh on every trigger.
  const invocableAgents = resolveInvocableAgents({
    candidatePrincipalIds: principalIds.slice(0, MAX_AGENTS_PER_MESSAGE),
    visibleAgents: directory.agents,
  })
  const invocablePrincipalIds = new Set(invocableAgents.map((agent) => agent.principalId))
  for (const principalId of principalIds.slice(0, MAX_AGENTS_PER_MESSAGE)) {
    if (invocablePrincipalIds.has(principalId)) continue
    logger.warn('[workspace-agent] mentioned agent is unavailable', {
      conversationId: args.conversationId,
      principalId,
      reason: 'no_agent_participant',
      workspaceId: args.workspaceId,
    })
  }
  return invocableAgents.map((agent) => ({
    agentId: agent.id,
    agentName: agent.name,
    agentPrincipalId: agent.principalId,
    instructions: agent.instructions,
    modelId: nativeAgentModelId(agent.modelId),
    ...(agent.effort ? { effort: agent.effort } : {}),
    harness: agent.harness,
  }))
}


/**
 * A cloud agent's instructions: the shared ones every surface gets (`agent-instructions.ts` in the bridge package) with
 * what was loaded for this turn. The harness adds how to run the turn (`buildHarnessInstructions`).
 *
 * Kept separate from the transcript: the room history is `messages`, so the
 * model can tell what it said from what it was told.
 */
export function buildAgentSystemPrompt(args: {
  agentName: string
  agentRole?: string
  contextBlock: string
  exposedToolIds: readonly string[]
  instructions: string
  isDefaultMaster: boolean
  memoryEnabled?: boolean
  /** A person sent this turn's request and can answer the reply (`personAwaitsReply`). */
  personWaiting?: boolean
}): string {
  return agentInstructions({
    name: args.agentName,
    instructions: args.instructions,
    role: args.agentRole,
    isDefault: args.isDefaultMaster,
    tools: args.exposedToolIds,
    runTools: HARNESS_CONTROL_TOOLS,
    memoryEnabled: args.memoryEnabled,
    personWaiting: args.personWaiting,
    context: args.contextBlock,
  })
}
