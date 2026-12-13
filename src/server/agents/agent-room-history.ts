import 'server-only'

import type { ModelMessage } from 'ai'
import { logger } from '@/server/observability/logger'
import { fillThreadHistory, type HistoryConverter } from '@/server/chat/thread-memory/fill-history'
import {
  ConvexThreadMemoryRepository,
  type ThreadMemoryRepository,
  type ThreadScope,
} from '@/server/chat/thread-memory/ThreadMemoryRepository'
import type { ConversationCollaborationRepository } from '@/server/conversations/ConversationCollaborationRepository'
import type { ConversationMessageRow } from '@/server/conversations/ActConversationRepository'
import { estimateTextTokens, type ThreadHistoryRow, type ThreadPosition } from '@/shared/chat/thread-memory'
import { createAgentMessageConverter, type AgentRoomParticipant } from './agent-turn-context'

const MESSAGE_TOKENS = 8
/** Cost: how much of the window the main timeline may take as background in a reply thread. */
const BACKGROUND_SHARE = 0.25
/** What the backend without thread memory can return at once. */
const LEGACY_PAGE = 100

/** The files a message carries, as thread memory reads them (`convex/chat/threadMemory.ts`). */
function filesOf(message: ConversationMessageRow): ThreadHistoryRow['files'] {
  const files = (message.parts ?? []).flatMap((part) => {
    if (part.type !== 'file' || typeof part.url !== 'string' || typeof part.mediaType !== 'string') return []
    const filename = typeof part.filename === 'string' ? part.filename : typeof part.fileName === 'string' ? part.fileName : undefined
    return [{ url: part.url, mediaType: part.mediaType, ...(filename ? { filename } : {}) }]
  })
  return files.length ? files : undefined
}

function rowFromMessage(message: ConversationMessageRow): ThreadHistoryRow {
  const files = filesOf(message)
  return {
    ...(files ? { files } : {}),
    id: message._id,
    position: { createdAt: message.createdAt, creationTime: 0 },
    role: message.role,
    turnId: message.turnId,
    content: message.content,
    ...(message.authorKind ? { authorKind: message.authorKind } : {}),
    ...(message.authorPrincipalId ? { authorPrincipalId: message.authorPrincipalId } : {}),
    ...(message.modelId ? { modelId: message.modelId } : {}),
    ...(message.status ? { status: message.status } : {}),
  }
}

/** Attached files cost more than their link; see `personal-history.ts`. */
const IMAGE_TOKENS = 2_000
const FILE_TOKENS = 10_000

function messageTokens(message: ModelMessage): number {
  if (typeof message.content === 'string') return estimateTextTokens(message.content) + MESSAGE_TOKENS
  return message.content.reduce((total, part) => total + (
    part.type === 'text' ? estimateTextTokens(part.text)
      : part.type === 'file' ? (part.mediaType.startsWith('image/') ? IMAGE_TOKENS : FILE_TOKENS)
        : estimateTextTokens(JSON.stringify(part))
  ), MESSAGE_TOKENS)
}

/**
 * A room agent's history for one turn. The main timeline and each reply thread are separate. In a reply thread, the
 * thread comes first, from its first message. If it all fits, some of the room left shows the main timeline just before
 * it as background. A main-timeline turn never sees what was said in reply threads.
 */
export async function loadAgentRoomHistory(args: {
  scope: ThreadScope
  agentPrincipalId: string
  participants: readonly AgentRoomParticipant[]
  /** The message this turn answers. */
  request: ConversationMessageRow
  budgetTokens: number
  /** Whether the deployed Convex backend can page a thread; see `isThreadMemoryBackendReady`. */
  backendReady: boolean
  collaboration: Pick<ConversationCollaborationRepository, 'listMessages'>
  repository?: Pick<ThreadMemoryRepository, 'readHistory'>
}): Promise<{ messages: ModelMessage[]; summarizeUntil: ThreadPosition | null }> {
  const { scope, budgetTokens } = args
  const toMessage = createAgentMessageConverter(args)
  const converter: HistoryConverter<ModelMessage> = {
    convert: row => toMessage(row),
    tokens: messageTokens,
    withText: (row, text) => toMessage(row, text),
  }
  const request = args.request.deletedAt ? undefined : rowFromMessage(args.request)

  if (!args.backendReady) {
    const { messages } = await fillThreadHistory({
      readPage: async () => {
        const rows = await args.collaboration.listMessages({
          actorUserId: scope.actorUserId, conversationId: scope.conversationId, workspaceId: scope.workspaceId, limit: LEGACY_PAGE,
        })
        return { rows: rows.filter(row => !row.deletedAt).map(rowFromMessage).reverse(), next: null, rowsRead: rows.length }
      },
      converter, budgetTokens, canLookUp: false, ...(request ? { request } : {}),
    })
    return { messages, summarizeUntil: null }
  }

  const repository = args.repository ?? new ConvexThreadMemoryRepository()
  let threadStart: ThreadPosition | undefined
  const history = await fillThreadHistory({
    readPage: async before => {
      const page = await repository.readHistory(scope, before ? { before } : {})
      threadStart ??= page.rows.find(row => row.id === scope.threadRootMessageId)?.position
      return page
    },
    converter, budgetTokens, canLookUp: true, ...(request ? { request } : {}),
  })
  const background = scope.threadRootMessageId && threadStart && history.complete
    ? await loadBackground(repository, scope, threadStart, converter,
      Math.min(budgetTokens - history.tokens, budgetTokens * BACKGROUND_SHARE))
    : []
  logger.info('[workspace-agent] history', {
    conversationId: scope.conversationId, replyThread: Boolean(scope.threadRootMessageId),
    messages: history.messages.length, estimatedSize: history.tokens, pagesRead: history.pagesRead, rowsRead: history.rowsRead,
    complete: history.complete, summarize: history.summarizeUntil !== null,
  })
  return {
    messages: [
      ...background,
      ...(history.note ? [{ role: 'user' as const, content: history.note }] : []),
      ...history.messages,
    ],
    summarizeUntil: history.summarizeUntil,
  }
}

/** The end of the main timeline before a reply thread starts: one page at most, and never a summary of it. */
async function loadBackground(
  repository: Pick<ThreadMemoryRepository, 'readHistory'>,
  scope: ThreadScope,
  threadStart: ThreadPosition,
  converter: HistoryConverter<ModelMessage>,
  budgetTokens: number,
): Promise<ModelMessage[]> {
  if (budgetTokens < 1_000) return []
  const { threadRootMessageId: _root, ...main } = scope
  const { messages } = await fillThreadHistory({
    readPage: async () => ({ ...await repository.readHistory(main, { before: threadStart }), next: null, summary: null }),
    converter, budgetTokens, canLookUp: false,
  })
  return messages.length === 0 ? [] : [
    { role: 'user', content: '[Background from the main conversation, just before this reply thread started:]' },
    ...messages,
    { role: 'user', content: '[The reply thread you are answering in starts here:]' },
  ]
}
