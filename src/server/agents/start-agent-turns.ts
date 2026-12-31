import 'server-only'

import { getOverlayServerContext } from '@/server/bootstrap'
import type { ChatToolRequestId } from '@/shared/chat/tool-requests'
import type { CurrentTab } from '@/shared/chat/current-tab'
import { logger } from '@/server/observability/logger'
import { startNativeHarnessTurn } from '@/server/harness/native-turn-start'
import { agentStartFailureMessage, agentStartFailureReason } from '@/server/app-api/v1/conversations/message/agent-start-failure'
import { requireWorkspaceExecution } from '@/server/billing/WorkspaceExecutionPolicy'
import {
  agentInvocationFor,
  resolveAddressedAgents,
  resolveWorkspaceAgentInvocations,
  WorkspaceAgentInvocationError,
  type AddressedAgent,
  type AddressedAgentsArgs,
  type WorkspaceAgentInvocation,
} from '@/server/agents/workspace-agent-invocation'

type WorkspaceAgentTurnsArgs = {
  actorUserId: string
  conversationId: string
  messageId: string
  mentionedPrincipalIds: string[]
  initiatorPrincipalId: string
  prompt: string
  /** The message's text, when a person wrote it (`resolveWorkspaceAgentInvocations`). */
  personText?: string
  memoryEnabled: boolean
  /** The browser tab the person shared with this message; the run drops it in a room others can read. */
  currentTab?: CurrentTab | null
  /** Tools the person chose for this message. They ask for a tool and never grant one. */
  requestedToolIds?: readonly ChatToolRequestId[]
  turnId: string
  threadRootMessageId?: string
  workspaceId: string
  /** False when the message was written by an agent, not a person, so there is no person's message to learn from. */
  extractHumanMemory?: boolean
  /** Assignment callers must know when a run could not be started. */
  strictErrors?: boolean
  /** What `acceptAgentMessage` returned for this message, so its agents and the workspace's plan aren't checked again. */
  accepted?: AddressedAgent[]
}

/**
 * Decides whether a person's message can be sent, before it is saved: finds the agents it asks for a reply and checks
 * that the workspace's plan and balance let them work. Throws `WorkspaceExecutionError` when they can't, so nothing is
 * saved. A message to people, or only to outside agents (which run on their own machines), needs no plan.
 */
export async function acceptAgentMessage(
  args: AddressedAgentsArgs,
  dependencies: {
    resolveAgents?: typeof resolveAddressedAgents
    requireExecution?: typeof requireWorkspaceExecution
  } = {},
): Promise<AddressedAgent[]> {
  const agents = await (dependencies.resolveAgents ?? resolveAddressedAgents)(args).catch((error) => {
    // Nobody was asked to reply, which is the common case for a message between people.
    if (error instanceof WorkspaceAgentInvocationError && error.reasonCode === 'no_agent_participant') return []
    throw error
  })
  if (agents.some((agent) => agent.harness !== 'mcp')) {
    await (dependencies.requireExecution ?? requireWorkspaceExecution)({
      userId: args.actorUserId, workspaceId: args.workspaceId, checkBudget: true,
    })
  }
  return agents
}

export type WorkspaceAgentTurnDispatcherDependencies = {
  resolveInvocations?: typeof resolveWorkspaceAgentInvocations
  requireExecution?: typeof requireWorkspaceExecution
  getCollaboration?: () => ReturnType<typeof getOverlayServerContext>['appData']['repositories']['conversationCollaboration']
  startNative?: typeof startNativeHarnessTurn
  /** Queues a message for outside agents (joined over MCP), which Overlay cannot start. */
  deliverToOutsideAgents?: (args: {
    actorUserId: string; workspaceId: string; conversationId: string; messageId: string; prompt: string
    threadRootMessageId?: string; targets: Array<{ agentId: string; turnId: string }>
  }) => Promise<Array<{ agentId: string; turnId: string; availability: 'online' | 'away' }>>
}

/**
 * Opens a durable run per agent that owes a reply, and starts the workflow that
 * writes it.
 *
 * This is the only thing that invokes a room agent. Triggering server-side is
 * what makes a turn asynchronous: the sender's request returns as soon as the
 * runs exist, and the turns continue whether or not anyone is still watching.
 * Whether the message can be sent at all is decided before it is saved
 * (`acceptAgentMessage`). Failures here come after that, so they are logged and
 * shown as a failed reply rather than raised.
 */
export async function startWorkspaceAgentTurns(
  args: WorkspaceAgentTurnsArgs,
  dependencies: WorkspaceAgentTurnDispatcherDependencies = {},
): Promise<WorkspaceAgentInvocation[]> {
  const collaboration = dependencies.getCollaboration?.()
    ?? getOverlayServerContext().appData.repositories.conversationCollaboration
  const resolved = args.accepted?.map((agent) => agentInvocationFor(agent, args.messageId))
    ?? await (dependencies.resolveInvocations ?? resolveWorkspaceAgentInvocations)(args)
  if (args.strictErrors && resolved.length === 0) {
    throw new WorkspaceAgentInvocationError('no_agent_participant')
  }
  const failures: unknown[] = []
  // An outside agent runs on its own machine: its message is queued for it to collect, and no run is opened.
  const outside = resolved.filter((invocation) => invocation.harness === 'mcp')
  const invocations = resolved.filter((invocation) => invocation.harness !== 'mcp')
  const queued = outside.length === 0 ? [] : await (dependencies.deliverToOutsideAgents
    ?? ((delivery) => getOverlayServerContext().mcpAgentNetwork.deliver(delivery)))({
    actorUserId: args.actorUserId, workspaceId: args.workspaceId, conversationId: args.conversationId, messageId: args.messageId,
    prompt: args.prompt, ...(args.threadRootMessageId ? { threadRootMessageId: args.threadRootMessageId } : {}),
    targets: outside.map((invocation) => ({ agentId: invocation.agentId, turnId: invocation.turnId })),
  }).catch((error) => {
    logger.error('[conversations/message POST] Failed to queue a message for an outside agent', { conversationId: args.conversationId, error, messageId: args.messageId })
    failures.push(error)
    return []
  })
  const queuedInvocations = outside.flatMap((invocation) => {
    const delivered = queued.find((entry) => entry.agentId === invocation.agentId)
    return delivered ? [{ ...invocation, availability: delivered.availability }] : []
  })
  const remembering = args.memoryEnabled && args.extractHumanMemory !== false && invocations.length > 0
    ? collaboration.enqueueMemoryExtraction({
      actorUserId: args.actorUserId,
      conversationId: args.conversationId,
      memoryOwnerId: args.actorUserId,
      messageId: args.messageId,
      targetActor: 'human',
      turnId: args.turnId,
      workspaceId: args.workspaceId,
    }).catch((error) => {
      logger.warn('[conversations/message POST] Failed to enqueue human memory extraction', { error })
    })
    : undefined
  await Promise.all(invocations.map(async (invocation) => {
    try {
      if (!args.accepted) await (dependencies.requireExecution ?? requireWorkspaceExecution)({
        userId: args.actorUserId,
        workspaceId: args.workspaceId,
        checkBudget: false,
      })
      const turn = await collaboration.startAgentTurn({
        actorUserId: args.actorUserId,
        agentId: invocation.agentId,
        authorPrincipalId: invocation.agentPrincipalId,
        clientNonce: invocation.invocationNonce,
        conversationId: args.conversationId,
        executionEngine: 'overlay_harness',
        initiatorPrincipalId: args.initiatorPrincipalId,
        modelId: invocation.modelId,
        threadRootMessageId: args.threadRootMessageId,
        turnId: invocation.turnId,
        userMessageId: args.messageId,
        workspaceId: args.workspaceId,
      })
      // A turn already exists for this (message, agent): a duplicate trigger,
      // or a retried send. Starting a second workflow against the same reply
      // row would bill the turn twice.
      if (turn.resumed) return
      if (!args.accepted) await (dependencies.requireExecution ?? requireWorkspaceExecution)({
        userId: args.actorUserId,
        workspaceId: args.workspaceId,
        checkBudget: true,
      })
      await (dependencies.startNative ?? startNativeHarnessTurn)({
        actorUserId: args.actorUserId,
        workspaceId: args.workspaceId,
        conversationId: args.conversationId,
        runId: turn.runId,
        memoryEnabled: args.memoryEnabled,
        ...(args.requestedToolIds?.length ? { requestedToolIds: args.requestedToolIds } : {}),
        ...(args.currentTab ? { currentTab: args.currentTab } : {}),
        ...(args.threadRootMessageId ? { threadRootMessageId: args.threadRootMessageId } : {}),
      })
    } catch (error) {
      failures.push(error)
      const turnErrorCode = error instanceof WorkspaceAgentInvocationError ? error.reasonCode : 'unexpected'
      const turnErrorDetail = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300)
      logger.error(`[conversations/message POST] Failed to start an agent turn: ${turnErrorCode} ${turnErrorDetail}`, {
        agentId: invocation.agentId,
        conversationId: args.conversationId,
        error,
        messageId: args.messageId,
      })
      const failureMessage = agentStartFailureMessage(invocation.agentName, error)
      await collaboration.recordAgentStartFailure({
        actorUserId: args.actorUserId,
        authorPrincipalId: invocation.agentPrincipalId,
        clientNonce: invocation.invocationNonce,
        content: failureMessage,
        conversationId: args.conversationId,
        failure: agentStartFailureReason(error),
        modelId: invocation.modelId,
        threadRootMessageId: args.threadRootMessageId,
        turnId: invocation.turnId,
        workspaceId: args.workspaceId,
      }).catch((persistenceError) => {
        logger.error('[conversations/message POST] Failed to persist agent-start failure', {
          agentId: invocation.agentId,
          conversationId: args.conversationId,
          error: persistenceError,
          messageId: args.messageId,
        })
      })
    }
  }))
  await remembering
  if (args.strictErrors && failures.length > 0) {
    throw failures[0] instanceof Error ? failures[0] : new Error('Agent turn could not be started.')
  }
  return [...invocations, ...queuedInvocations]
}
