import 'server-only'

import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import {
  THREAD_MEMORY_REVISION,
  type ThreadHistoryPage,
  type ThreadPosition,
  type ThreadSummaryBatch,
} from '@/shared/chat/thread-memory'

/** The thread a run belongs to. Built only from the run's own server-side identity, never from model input. */
export type ThreadScope = {
  actorUserId: string
  workspaceId: string
  conversationId: string
  /** Set when the run answers in a reply thread. */
  threadRootMessageId?: string
}

export type ThreadLookupMessage = {
  messageId: string
  at: number
  from: string
  text: string
  nextOffset?: number
  messageChars?: number
}

export interface ThreadMemoryRepository {
  readHistory(scope: ThreadScope, args: { replyModelId?: string; before?: ThreadPosition }): Promise<ThreadHistoryPage>
  claimSummaryBatch(scope: ThreadScope, args: {
    replyModelId?: string
    claimId: string
    until: ThreadPosition
    maxTokens: number
  }): Promise<ThreadSummaryBatch | null>
  saveSummary(scope: ThreadScope, args: { replyModelId?: string; claimId: string; summary: string }): Promise<boolean>
  search(scope: ThreadScope, args: { query: string; cursor?: string }): Promise<{
    matches: Array<{ messageId: string; at: number; from: string; excerpt: string }>
    nextCursor: string | null
  }>
  read(scope: ThreadScope, args: { direction: 'older' | 'newer'; from?: ThreadPosition }): Promise<{
    messages: ThreadLookupMessage[]
    next: ThreadPosition | null
  }>
  readMessage(scope: ThreadScope, args: { messageId: string; offset: number }): Promise<
    (Omit<ThreadLookupMessage, 'messageChars'> & { position: ThreadPosition }) | null
  >
}

/**
 * Whether the deployed Convex backend has these functions. Web is deployed first, and production hides missing-function
 * errors, so only this marker counts. Any other error still reaches the caller.
 */
export function isThreadMemoryBackendReady(settings: unknown): boolean {
  return typeof settings === 'object' && settings !== null && 'threadMemoryRevision' in settings
    && settings.threadMemoryRevision === THREAD_MEMORY_REVISION
}

function scopeArgs(scope: ThreadScope) {
  return {
    serverSecret: getInternalApiSecret(),
    actorUserId: scope.actorUserId,
    workspaceId: scope.workspaceId,
    conversationId: scope.conversationId,
    ...(scope.threadRootMessageId ? { threadRootMessageId: scope.threadRootMessageId } : {}),
  }
}

async function query<T>(name: string, scope: ThreadScope, args: Record<string, unknown>): Promise<T> {
  return await convex.query<T>(`chat/threadMemory:${name}`, { ...args, ...scopeArgs(scope) }, { throwOnError: true }) as T
}

async function mutation<T>(name: string, scope: ThreadScope, args: Record<string, unknown>): Promise<T> {
  return await convex.mutation<T>(`chat/threadMemory:${name}`, { ...args, ...scopeArgs(scope) }, { throwOnError: true }) as T
}

export class ConvexThreadMemoryRepository implements ThreadMemoryRepository {
  readHistory: ThreadMemoryRepository['readHistory'] = (scope, args) => query('readHistory', scope, args)
  claimSummaryBatch: ThreadMemoryRepository['claimSummaryBatch'] = (scope, args) => mutation('claimSummaryBatch', scope, args)
  saveSummary: ThreadMemoryRepository['saveSummary'] = (scope, args) => mutation('saveSummary', scope, args)
  search: ThreadMemoryRepository['search'] = (scope, args) => query('search', scope, args)
  read: ThreadMemoryRepository['read'] = (scope, args) => query('read', scope, args)
  readMessage: ThreadMemoryRepository['readMessage'] = (scope, args) => query('readMessage', scope, args)
}
