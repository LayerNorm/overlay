import { sendAgain } from '../lib/sendAgain'
import type { FunctionReturnType } from 'convex/server'
import { api, mutateConvex, subscribeConvex, type Id } from './convexClient'
import { mobileOverlayAppClient } from './overlayClient'
import { getRequestWorkspaceId } from './appApi'
import type { NativeAgentApproval } from '../../../src/shared/agents/native-agent-approval'
import type { NativeAgentInput } from '../../../src/shared/agents/native-agent-input'
import type { RoomMessageRecord } from '../lib/roomMessages'
import type { OutgoingMessage } from '../lib/outgoingMessage'
import { transcriptPaging, type TranscriptPaging } from '../lib/transcriptPaging'
import { openRoomMessage, type OpenedMessage } from './openRoomMessage'
import { watchMessageWindow, type MessageWindowHandle } from './messageWindow'
import { projectActivePublicStreams } from '../../../src/shared/chat/public-stream-projection'
import { transcriptPageMessages } from '../../../src/shared/chat/transcript-limits'

export type AgentRecord = NonNullable<
  FunctionReturnType<typeof api.agents.directory.get>
>
export type ThreadBundle = FunctionReturnType<typeof api.agents.threads.bundle>
export type ThreadActivity = FunctionReturnType<
  typeof api.agents.threads.activity
>
export type ThreadCompatibility = FunctionReturnType<
  typeof api.collaboration.rooms.compatibility
>
export type AgentComputer = NonNullable<
  FunctionReturnType<typeof api.computers.browse.list>
>[number]
export type AgentFiles = FunctionReturnType<
  typeof api.files.browse.forConversation
>

export function watchAgentFiles(
  workspaceId: string,
  conversationId: string,
  value: (files: AgentFiles) => void,
  error: (reason: unknown) => void,
) {
  return subscribeConvex(
    api.files.browse.forConversation,
    { workspaceId, conversationId },
    value,
    error,
  )
}

export type AgentMessages = {
  /** Oldest first. */
  messages: RoomMessageRecord[]
  paging: TranscriptPaging
}

/** The thread's messages, newest page first. Reports null while nothing can be shown. */
export function watchAgentMessages(
  workspaceId: string,
  conversationId: string,
  value: (loaded: AgentMessages | null) => void,
  error: (reason: unknown) => void,
): Omit<MessageWindowHandle, 'openAround'> & { openMessage: (messageId: string) => Promise<OpenedMessage> } {
  const args = {
    workspaceId,
    conversationId: conversationId as Id<'conversations'>,
  }
  let stopped = false
  const messages = watchMessageWindow({
    query: api.collaboration.rooms.messagePage,
    args,
    pageSize: transcriptPageMessages('ai'),
    replies: {
      query: api.collaboration.rooms.activePublicStreams,
      args,
      generatingId: (message) =>
        message.status === 'generating' ? message.id : null,
    },
    onChange: (view) => {
      if (view.loadingFirst) {
        if (view.failed) value(null)
        return
      }
      const rows: RoomMessageRecord[] = view.rows.map((row) => row.message)
      value({
        messages: projectActivePublicStreams(rows, view.streams).reverse(),
        paging: transcriptPaging(view, (message) => message.id),
      })
    },
    onError: error,
  })
  return {
    ...messages,
    openMessage: (messageId) =>
      openRoomMessage(() => (stopped ? undefined : messages), args, null, messageId),
    stop: () => {
      stopped = true
      messages.stop()
    },
  }
}

export function watchAgent(
  workspaceId: string,
  agentId: string,
  value: (agent: AgentRecord | null) => void,
  error: (reason: unknown) => void,
) {
  return subscribeConvex(
    api.agents.directory.get,
    { workspaceId, agentId },
    value,
    error,
  )
}

export function watchAgentThreads(
  workspaceId: string,
  agentId: string,
  bundle: (value: ThreadBundle) => void,
  activity: (value: ThreadActivity) => void,
  error: (reason: unknown) => void,
) {
  const stops: Array<() => void> = []
  try {
    stops.push(
      subscribeConvex(
        api.agents.threads.bundle,
        { workspaceId, agentId },
        bundle,
        error,
      ),
    )
    stops.push(
      subscribeConvex(
        api.agents.threads.activity,
        { workspaceId, agentId },
        activity,
        error,
      ),
    )
  } catch (reason) {
    stops.forEach((stop) => stop())
    throw reason
  }
  return () => stops.forEach((stop) => stop())
}

export function watchThreadCompatibility(
  workspaceId: string,
  conversationId: string,
  value: (result: ThreadCompatibility) => void,
  error: (reason: unknown) => void,
) {
  return subscribeConvex(
    api.collaboration.rooms.compatibility,
    { workspaceId, conversationId: conversationId as Id<'conversations'> },
    value,
    error,
  )
}

export function watchAgentComputers(
  workspaceId: string,
  value: (computers: AgentComputer[] | null) => void,
  error: (reason: unknown) => void,
) {
  return subscribeConvex(
    api.computers.browse.list,
    { workspaceId },
    value,
    error,
  )
}

export function archiveAgentThread(
  workspaceId: string,
  agentId: string,
  conversationId: string,
  archived: boolean,
) {
  return mutateConvex(api.agents.threads.setArchived, {
    workspaceId,
    agentId,
    conversationId: conversationId as Id<'conversations'>,
    archived,
  })
}

export function removeAgentThread(
  workspaceId: string,
  agentId: string,
  conversationId: string,
) {
  return mutateConvex(api.agents.threads.remove, {
    workspaceId,
    agentId,
    conversationId: conversationId as Id<'conversations'>,
  })
}

function currentWorkspace(workspaceId: string) {
  if (getRequestWorkspaceId() !== workspaceId)
    throw new Error('Workspace changed. Reopen this thread.')
  return { headers: { 'x-overlay-workspace-id': workspaceId } }
}

export async function sendAgentMessage(
  workspaceId: string,
  conversationId: string,
  message: OutgoingMessage,
  nonce: string,
  mentionedPrincipalIds: readonly string[] = [],
) {
  if (!message.content.trim() && !message.parts?.length) throw new Error('Write a message first.')
  const result = await sendAgain(() => mobileOverlayAppClient.conversations.addMessage(
    {
      conversationId,
      ...message,
      content: message.content.trim(),
      turnId: nonce,
      clientNonce: nonce,
      role: 'user',
      mode: 'act',
      contentType: 'text',
      mentionedPrincipalIds: [...mentionedPrincipalIds],
      memoryEnabled: true,
    },
    { ...currentWorkspace(workspaceId), idempotencyKey: `agent:${nonce}` },
  ))
  if (!result.success) throw new Error('Could not send message.')
}

export async function stopAgentReply(
  workspaceId: string,
  conversationId: string,
  messageId: string,
) {
  const response = await mobileOverlayAppClient.conversations.stopResponse(
    { conversationId, messageId },
    currentWorkspace(workspaceId),
  )
  if (!response.ok)
    throw new Error(
      'Could not confirm that the response stopped. It may still be running.',
    )
}

function requestScope(
  workspaceId: string,
  conversationId: string,
  userId: string,
  request: NativeAgentApproval | NativeAgentInput,
) {
  if (request.conversationId !== conversationId || request.userId !== userId)
    throw new Error('This request belongs to the person who started the run.')
  return currentWorkspace(workspaceId)
}

export async function decideAgentApproval(
  workspaceId: string,
  conversationId: string,
  userId: string,
  request: NativeAgentApproval,
  approved: boolean,
) {
  const result = await mobileOverlayAppClient.conversations.submitRunApproval(
    {
      conversationId,
      agentRunId: request.runId,
      token: request.token,
      approved,
    },
    requestScope(workspaceId, conversationId, userId, request),
  )
  if (!result.success) throw new Error('Could not send decision.')
}

export async function answerAgentQuestion(
  workspaceId: string,
  conversationId: string,
  userId: string,
  request: NativeAgentInput,
  text: string,
) {
  if (!text.trim()) throw new Error('Write an answer first.')
  const result = await mobileOverlayAppClient.conversations.submitRunInput(
    {
      conversationId,
      agentRunId: request.runId,
      token: request.token,
      text: text.trim(),
    },
    requestScope(workspaceId, conversationId, userId, request),
  )
  if (!result.success) throw new Error('Could not send your reply.')
}

export async function renameAgentThread(workspaceId: string, agentId: string, conversationId: string, title: string): Promise<void> {
  await mutateConvex(api.agents.threads.rename, { workspaceId, agentId, conversationId: conversationId as Id<'conversations'>, title })
}
