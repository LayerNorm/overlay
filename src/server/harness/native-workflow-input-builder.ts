import 'server-only'
import { importedChatInstructions } from '@overlay/desktop-bridge/imported-chats'
import { withCurrentTab, type CurrentTab } from '@/shared/chat/current-tab'
import { agentToolRequestsPrompt, type ChatToolRequestId } from '@/shared/chat/tool-requests'
import { colleagueMentionInstructions } from '@/server/agents/colleague-mentions'
import { includedItemsOfMessage, includedItemsPrompt } from '@/shared/agents/included-items'

import type { NativeHarnessWorkflowInput } from './native-workflow-input'
import type { HarnessModelSettings } from './ports'
import type { WorkspaceAgentReasoningLevel } from '@overlay/workspace-contracts'
import type { ModelMessage } from 'ai'
import { loadAgentRoomHistory } from '@/server/agents/agent-room-history'
import { buildAgentSystemPrompt } from '@/server/agents/workspace-agent-invocation'
import { readThreadModelLimits, threadHistoryBudget } from '@/server/chat/thread-memory/budget'
import { startThreadSummary } from '@/server/workflows/thread-summary'
import { estimateTextTokens } from '@/shared/chat/thread-memory'
import { prepareWorkspaceAgentInputs } from '@/server/agents/workspace-agent-preparation'
import { getOverlayServerContext } from '@/server/bootstrap'
import { asConversationId } from '@/server/conversations/ActConversationRepository'
import { personAwaitsReply } from '@/shared/agents/person-awaits-reply'
import { isSharedRoom } from '@/shared/agents/room-access'
import { ConvexHarnessRepository } from './ConvexHarnessRepository'
import type { AgentRun } from '@/shared/agents/agent-run'
import type { ChosenThreadWork, ThreadWork } from '@/shared/agents/thread-work'
import { threadWorkInstructions } from '@/server/agents/thread-work/thread-work-prompt'

import { ConvexThreadWorkRepository } from '@/server/agents/thread-work/ConvexThreadWorkRepository'

/** The computer and folders an agent thread chose, if any (internal/develop/thread-folders.md). */
function chosenWork(work: ChosenThreadWork | null): ChosenThreadWork | undefined {
  return work && (work.computer || work.folders.length > 0 || work.folderChanged || work.computerChanged) ? work : undefined
}

type NativeInputArgs = {
  actorUserId: string
  workspaceId: string
  conversationId: string
  runId: string
  memoryEnabled: boolean
  /** The browser tab shared with the message this run answers. */
  currentTab?: CurrentTab
  /** Tools the person chose for this message. They ask for a tool and never grant one. */
  requestedToolIds?: readonly ChatToolRequestId[]
  parentRunId?: string
  threadRootMessageId?: string
}
type PreparedWorkspaceInputs = Awaited<ReturnType<typeof prepareWorkspaceAgentInputs>>

export function nativeWorkflowSettingsForReasoning(
  reasoning?: WorkspaceAgentReasoningLevel,
): HarnessModelSettings | undefined {
  return reasoning && reasoning !== 'provider-default' ? { reasoning } : undefined
}

function assertNativeRunIdentity(run: AgentRun | null, args: NativeInputArgs): asserts run is AgentRun {
  if (!run || run.id !== args.runId || run.userId !== args.actorUserId
    || run.conversationId !== args.conversationId || run.mode !== 'room'
    || run.runner !== 'workflow' || run.executionEngine !== 'overlay_harness'
    || !run.agentId || !run.agentPrincipalId || !run.initiatorPrincipalId) {
    throw new Error('The native agent run identity is unavailable.')
  }
}

async function prepareNativeRoomInputs(
  args: NativeInputArgs,
  run: AgentRun,
  inheritedSharedRoom: boolean,
  work: ThreadWork | undefined,
): Promise<PreparedWorkspaceInputs> {
  return await prepareWorkspaceAgentInputs({
    // The thread's computer decides which tools the model is offered, not only where they run.
    ...(work ? { work } : {}),
    actorUserId: run.userId,
    agentId: run.agentId!,
    conversationId: run.conversationId,
    messageId: run.userMessageId!,
    memoryEnabled: args.memoryEnabled,
    workspaceId: args.workspaceId,
    includeAutoRetrieval: false,
    inheritedSharedRoom,
  })
}

function assertPreparedRoomIdentity(
  args: NativeInputArgs,
  run: AgentRun,
  prepared: PreparedWorkspaceInputs,
): void {
  const triggeringMessage = prepared.room.triggeringMessage
  // An outside agent (joined over MCP) has no Overlay run to be a parent, so a turn its message starts is opened
  // for the person it acts for: the message is the agent's, the initiator is that person.
  const fromOutsideAgent = () => triggeringMessage?.authorKind === 'agent'
    && prepared.room.directory.agents.some(agent => agent.principalId === triggeringMessage.authorPrincipalId
      && agent.harness === 'mcp' && !agent.archivedAt)
  const validTriggerAuthor = (triggeringMessage?.authorKind === 'human' || triggeringMessage?.authorKind === 'agent')
    && (triggeringMessage.authorPrincipalId === run.initiatorPrincipalId || fromOutsideAgent())
  if (!prepared.room.conversation.workspaceId || prepared.room.conversation.workspaceId !== args.workspaceId
    || prepared.agent.harness !== 'overlay' || prepared.agent.principalId !== run.agentPrincipalId
    || !validTriggerAuthor) {
    throw new Error('The native agent room identity changed.')
  }
}

/** The thread's history, sized to what this run's instructions and tools leave of the model's window. */
async function loadNativeRoomHistory(
  run: AgentRun,
  prepared: PreparedWorkspaceInputs,
  instructions: string,
): Promise<ModelMessage[]> {
  const { room, agent, threadRootMessageId } = prepared
  const scope = {
    actorUserId: run.userId, workspaceId: room.conversation.workspaceId!, conversationId: run.conversationId,
    ...(threadRootMessageId ? { threadRootMessageId } : {}),
  }
  const fixedTokens = estimateTextTokens(instructions) + estimateTextTokens(JSON.stringify(prepared.toolDefinitions))
  const history = await loadAgentRoomHistory({
    scope,
    agentPrincipalId: agent.principalId,
    participants: room.participants,
    request: room.triggeringMessage!,
    budgetTokens: threadHistoryBudget(await readThreadModelLimits(prepared.modelId, run.userId), fixedTokens),
    backendReady: prepared.threadMemoryReady,
    collaboration: room.collaboration,
  })
  if (history.summarizeUntil) {
    await startThreadSummary({
      scope, kind: 'room', until: history.summarizeUntil, modelId: prepared.modelId,
      billingProgrammaticSubjectId: `agent:${agent.id}`,
    })
  }
  return history.messages
}

async function buildNativeWorkflowInput(
  args: NativeInputArgs,
  run: AgentRun,
  prepared: PreparedWorkspaceInputs,
  inheritedSharedRoom: boolean,
  work: ThreadWork | undefined,
  workBlock: string,
): Promise<NativeHarnessWorkflowInput> {
  const room = prepared.room
  const sharedRoom = inheritedSharedRoom || isSharedRoom({
    conversationType: room.conversationType,
    channelVisibility: room.conversation.channelVisibility,
    humanParticipants: room.participants.filter(participant => participant.principalType === 'human').length,
  })
  const settings = nativeWorkflowSettingsForReasoning(prepared.agent.reasoning)
  const included = includedItemsPrompt(includedItemsOfMessage(room.triggeringMessage), sharedRoom)
  const requested = args.parentRunId ? '' : agentToolRequestsPrompt(args.requestedToolIds ?? [])
  const colleagues = !args.parentRunId && room.conversation.agentId && room.triggeringMessage?.authorKind === 'human'
    ? colleagueMentionInstructions({
        text: room.latestUserText, conversationId: run.conversationId,
        selfPrincipalId: prepared.agent.principalId, agents: room.directory.agents,
      })
    : ''
  const instructions = buildAgentSystemPrompt({
    agentName: prepared.agent.name,
    agentRole: prepared.agent.agentRole,
    contextBlock: prepared.turnContext.contextBlock,
    exposedToolIds: prepared.toolDefinitions.map(definition => definition.name),
    instructions: prepared.agent.instructions,
    isDefaultMaster: Boolean(prepared.agent.isDefault),
    memoryEnabled: args.memoryEnabled,
    personWaiting: personAwaitsReply(room.triggeringMessage, Boolean(args.parentRunId)),
  }) + (workBlock ? `\n\n${workBlock}` : '') + (included ? `\n\n${included}` : '') + (requested ? `\n\n${requested}` : '')
    + (colleagues ? `\n\n${colleagues}` : '')
  const messages = await loadNativeRoomHistory(run, prepared, instructions)
  return {
    access: {
      actorUserId: run.userId,
      runId: `workspace:${run.id}`,
      workspaceId: room.conversation.workspaceId!,
      principalId: run.initiatorPrincipalId!,
      agentId: run.agentId!,
      agentPrincipalId: run.agentPrincipalId!,
      conversationId: run.conversationId,
      agentRunId: run.id,
      userMessageId: run.userMessageId!,
      assistantMessageId: run.assistantMessageId!,
      turnId: run.turnId!,
    },
    context: {
      modelId: prepared.modelId,
      memoryEnabled: args.memoryEnabled,
      sharedRoom,
      requestFingerprint: prepared.requestFingerprint,
      ...(work ? { work, agentName: prepared.agent.name } : {}),
    },
    definitions: prepared.toolDefinitions,
    instructions,
    // Never in a room others can read, where the agent's reply could reveal what the person is browsing.
    messages: withCurrentTab(messages, sharedRoom || args.parentRunId ? null : args.currentTab,
      (content): ModelMessage => ({ role: 'user', content })),
    ...(settings ? { settings } : {}),
  }
}

export async function buildNativeHarnessWorkflowInput(args: NativeInputArgs): Promise<NativeHarnessWorkflowInput> {
  const server = getOverlayServerContext()
  const run = await server.appData.repositories.conversations.getLatestAgentRun({
    agentRunId: args.runId,
    conversationId: asConversationId(args.conversationId),
    userId: args.actorUserId,
  })
  assertNativeRunIdentity(run, args)
  const repository = new ConvexHarnessRepository()
  // A sub-run inherits its parent's restrictions; a root run keeps those already recorded for it; a new root starts
  // from its conversation's.
  const roomRestrictions = await (args.parentRunId
    ? repository.refreshRoomContextRestrictions({ actorUserId: args.actorUserId, runId: args.parentRunId })
    : run.harnessRunId
      ? repository.get({ actorUserId: args.actorUserId, runId: run.harnessRunId }).then(() =>
        repository.refreshRoomContextRestrictions({ actorUserId: args.actorUserId, runId: run.harnessRunId! }))
      : repository.resolveConversationRoomRestrictions({
        actorUserId: args.actorUserId, workspaceId: args.workspaceId, conversationId: args.conversationId,
      }))
  const inheritedSharedRoom = roomRestrictions.inheritedSharedRoom
  // A thread whose choices can't be read runs as before, without folders, rather than failing the turn.
  const work = chosenWork(await new ConvexThreadWorkRepository().getWork(run.conversationId).catch((_error: unknown) => null))
  const prepared = await prepareNativeRoomInputs(args, run, inheritedSharedRoom, work)
  assertPreparedRoomIdentity(args, run, prepared)
  const [workInstructions, continued] = await Promise.all([
    work ? threadWorkInstructions({ work, workspaceId: args.workspaceId, actorUserId: run.userId }) : Promise.resolve(''),
    new ConvexThreadWorkRepository().continuedFrom(run.conversationId).catch((_error: unknown) => null),
  ])
  const workBlock = [workInstructions, continued?.text ? continuedThreadInstructions(continued) : ''].filter(Boolean).join('\n\n')
  return await buildNativeWorkflowInput(args, run, prepared, inheritedSharedRoom, work, workBlock)
}

/** A cloud thread that continues a synced thread, or a chat from another app, starts from what was said there. */
function continuedThreadInstructions(continued: { title: string; computerName: string | null; importedFrom: string | null; text: string }): string {
  if (continued.importedFrom) return importedChatInstructions({ title: continued.title, app: continued.importedFrom, text: continued.text })
  const where = continued.computerName ? `on their computer “${continued.computerName}”` : 'on their computer'
  return [
    `This thread continues “${continued.title}”, a thread the person had with you ${where}. Here is what was said there.`,
    'Files you changed there stay on that computer; this thread runs in the cloud unless the person lets you use their computer.',
    '<earlier-thread>', continued.text, '</earlier-thread>',
  ].join('\n')
}
