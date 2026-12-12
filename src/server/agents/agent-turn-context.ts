import 'server-only'

import { MCP_AGENT_MODEL_ID, OUTSIDE_AGENT_AUTHOR_NOTE } from '@/shared/mcp/agent-network'
import type { ModelMessage } from 'ai'
import { getOverlayServerContext } from '@/server/bootstrap'
import { logger } from '@/server/observability/logger'
import { isSharedRoom, roomContextAccess } from '@/shared/agents/room-access'
import {
  buildMemoryContext,
  buildSkillDirectoryContext,
} from '@/server/conversations/ActContextService'

/** Roster lines are cheap, but a large channel should not crowd out the transcript. */
const AGENT_ROSTER_LIMIT = 40
export const CLOSED_AGENT_TURN_NOTE = '[This earlier turn ended without a reply. Its request is closed; do not resume it unless it is asked again.]'

export type AgentRoomMessage = {
  _id: string
  authorKind?: 'human' | 'agent' | 'model' | 'system'
  authorPrincipalId?: string
  content: string
  deletedAt?: number
  /** `mcp:external` marks a message an outside agent wrote. */
  modelId?: string
  status?: 'generating' | 'completed' | 'error'
  /** Files attached to the message. Only other people's and agents' files are shown to the model. */
  files?: Array<{ url: string; mediaType: string; filename?: string }>
}

export type AgentRoomParticipant = {
  displayName?: string
  principalId: string
  principalType: 'human' | 'agent'
}

export type AgentTurnContext = {
  /** Retrieval, memory, and skills, ready to append to the system prompt. */
  contextBlock: string
  /** Whether any memory was actually recalled, for logging. */
  recalledMemory: boolean
}

/**
 * Loads everything an agent needs to know before it answers.
 *
 * Room agents used to run on a flattened `"Name: text"` string with no memory,
 * no retrieval, and no skills — which is why an agent granted "Persistent
 * memory" could still truthfully say it knew nothing about the user. This
 * builds the same context personal chat gets (`ActContextService.loadTurnContext`)
 * plus the room-native context personal chat has no need for: who is in the
 * room, and which of them is the agent itself.
 *
 * Every source is individually fallible and individually caught: a retrieval
 * outage should cost the agent some context, not the whole turn.
 */
export async function buildAgentTurnContext(args: {
  accessToken?: string
  actorUserId: string
  agentName: string
  agentPrincipalId: string
  billingProgrammaticSubjectId?: string
  conversationTitle?: string
  conversationType: 'personal' | 'dm' | 'channel'
  /** Whether a channel is public or private; part of deciding whether the room is shared. */
  channelVisibility?: string | null
  idempotencyKey: string
  latestUserText: string
  memoryEnabled: boolean
  participants: readonly AgentRoomParticipant[]
  requestFingerprint: string
  workspaceId: string
  includeAutoRetrieval?: boolean
  inheritedSharedRoom?: boolean
}): Promise<AgentTurnContext> {
  const server = getOverlayServerContext()
  // The room rule: in a room others can read, the summoner's private memory, files, and skills are not loaded for the agent
  // (its reply is visible to everyone there). What the workspace shares still is.
  const access = roomContextAccess(args.inheritedSharedRoom === true || isSharedRoom({
    conversationType: args.conversationType,
    channelVisibility: args.channelVisibility,
    humanParticipants: args.participants.filter((participant) => participant.principalType === 'human').length,
  }))

  const memoriesTask: Promise<string> = args.memoryEnabled
    ? (async () => {
        try {
          const [memories, profile] = await Promise.all([
            server.appData.repositories.conversations.listMemories({
              userId: args.actorUserId,
              workspaceId: args.workspaceId,
              workspaceOnly: !access.personalMemory,
            }),
            access.personalMemory
              ? server.appData.repositories.conversations.getMemoryProfile?.({
                  userId: args.actorUserId,
                  workspaceId: args.workspaceId,
                }) ?? Promise.resolve(null)
              : Promise.resolve(null),
          ])
          return buildMemoryContext(memories ?? [], profile)
        } catch (error) {
          logger.warn('[workspace-agent] memory load failed', { error })
          return ''
        }
      })()
    : Promise.resolve('')

  const retrievalTask: Promise<string> = (async () => {
    if (args.includeAutoRetrieval === false || !args.latestUserText.trim()) return ''
    try {
      const { buildAutoRetrievalBundle } = await import('@/server/knowledge/ask-knowledge-context')
      const bundle = await buildAutoRetrievalBundle({
        accessToken: args.accessToken,
        billing: {
          actorUserId: args.actorUserId,
          idempotencyKey: args.idempotencyKey,
          operationId: 'workspace.agent.auto-retrieval',
          ...(args.billingProgrammaticSubjectId
            ? { programmaticSubjectId: args.billingProgrammaticSubjectId }
            : {}),
          requestFingerprint: args.requestFingerprint,
        },
        includeMemories: args.memoryEnabled,
        userId: args.actorUserId,
        userMessage: args.latestUserText,
        workspaceId: args.workspaceId,
        // In a room others can read, only what the workspace shares (its files and knowledge), never the summoner's.
        workspaceOnly: !access.personalRetrieval,
      })
      return bundle.extension
    } catch (error) {
      logger.warn('[workspace-agent] auto-retrieval failed', { error })
      return ''
    }
  })()

  const skillsTask: Promise<string> = (async () => {
    try {
      const directory = await server.appData.repositories.conversations.listSkillDirectory({
        userId: args.actorUserId,
        workspaceId: args.workspaceId,
        workspaceOnly: !access.personalSkills,
      })
      return buildSkillDirectoryContext(
        (directory ?? [])
          .filter((skill) => skill.enabled !== false)
          .map((skill) => ({ name: skill.name, description: skill.description ?? '' })),
      )
    } catch (error) {
      logger.warn('[workspace-agent] skill directory load failed', { error })
      return ''
    }
  })()

  const [memoryContext, retrievalContext, skillsContext] = await Promise.all([
    memoriesTask,
    retrievalTask,
    skillsTask,
  ])

  const contextBlock = [
    buildRoomContext({
      agentName: args.agentName,
      agentPrincipalId: args.agentPrincipalId,
      conversationTitle: args.conversationTitle,
      conversationType: args.conversationType,
      participants: args.participants,
    }),
    memoryContext,
    retrievalContext,
    skillsContext,
  ].filter((section) => section.trim()).join('\n')

  return {
    contextBlock,
    recalledMemory: Boolean(memoryContext.trim() || retrievalContext.trim()),
  }
}

/**
 * Describes the room the agent is speaking in.
 *
 * Without this an agent in a channel cannot tell who it is talking to, cannot
 * address people by name, and cannot tell its own past messages from another
 * agent's.
 */
export function buildRoomContext(args: {
  agentName: string
  agentPrincipalId: string
  conversationTitle?: string
  conversationType: 'personal' | 'dm' | 'channel'
  participants: readonly AgentRoomParticipant[]
}): string {
  const roster = args.participants
    .slice(0, AGENT_ROSTER_LIMIT)
    .map((participant) => {
      const name = participant.displayName?.trim() || 'Unnamed'
      const self = participant.principalId === args.agentPrincipalId ? ' (you)' : ''
      return `- ${name} — ${participant.principalType}${self}`
    })
  const omitted = Math.max(0, args.participants.length - AGENT_ROSTER_LIMIT)
  if (omitted > 0) roster.push(`- [${omitted} more participants omitted]`)
  const place = args.conversationType === 'channel'
    ? `the #${args.conversationTitle?.trim() || 'channel'} channel`
    : 'a direct message'
  return [
    `\n\nRoom: you are ${args.agentName}, replying in ${place}.`,
    roster.length > 0 ? `Participants:\n${roster.join('\n')}` : '',
  ].filter(Boolean).join('\n')
}

/**
 * Who wrote a message, as the model is shown it. Several people and agents share the `user` role, so each line carries
 * its author's name. That is context inside the message, not a substitute for the role.
 */
function authoredLine(message: Omit<AgentRoomMessage, '_id'>, content: string, names: ReadonlyMap<string, string | undefined>): string {
  const fallback = message.authorKind === 'agent' ? 'Agent' : 'Teammate'
  const author = (message.authorPrincipalId ? names.get(message.authorPrincipalId) : undefined) || fallback
  const outside = message.authorKind === 'agent' && message.modelId === MCP_AGENT_MODEL_ID
  return `${author}${outside ? ` ${OUTSIDE_AGENT_AUTHOR_NOTE}` : ''}: ${content}`
}

function participantNames(participants: readonly AgentRoomParticipant[]): Map<string, string | undefined> {
  return new Map(participants.map((participant) => [participant.principalId, participant.displayName?.trim()]))
}

/**
 * Turns one room message into a model message. The agent's own past messages become `assistant` turns and everyone
 * else's become `user` turns, so the model can tell what it already said. Null leaves out a message that says nothing.
 */
export function createAgentMessageConverter(args: {
  agentPrincipalId: string
  participants: readonly AgentRoomParticipant[]
}): (message: Omit<AgentRoomMessage, '_id'>, content?: string) => ModelMessage | null {
  const names = participantNames(args.participants)
  return (message, content = message.content) => {
    if (message.deletedAt) return null
    const said = Boolean(message.content.trim())
    if (message.authorKind !== 'agent' || message.authorPrincipalId !== args.agentPrincipalId) {
      const files = message.files ?? []
      if (!said && files.length === 0) return null
      const text = authoredLine(message, said ? content : '(attached files only)', names)
      if (files.length === 0) return { role: 'user', content: text }
      return {
        role: 'user',
        content: [
          { type: 'text', text },
          ...files.map(file => ({
            type: 'file' as const, data: file.url, mediaType: file.mediaType, ...(file.filename ? { filename: file.filename } : {}),
          })),
        ],
      }
    }
    if (message.status === 'generating') return said ? { role: 'assistant', content } : null
    const closed = message.status === 'error' || !said
    return { role: 'assistant', content: closed ? CLOSED_AGENT_TURN_NOTE : content }
  }
}

/**
 * Names every author, including the agents themselves. All agents in a room share its summary, so it can't be written
 * from one agent's point of view. Null leaves out what the messages themselves leave out.
 */
export function createRoomTranscriptFormatter(
  participants: readonly AgentRoomParticipant[],
): (message: Omit<AgentRoomMessage, '_id'>) => string | null {
  const names = participantNames(participants)
  return (message) => {
    if (message.deletedAt || !message.content.trim()) return null
    const failed = message.authorKind === 'agent' && message.status === 'error'
    return authoredLine(message, failed ? CLOSED_AGENT_TURN_NOTE : message.content, names)
  }
}
