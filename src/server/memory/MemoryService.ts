import 'server-only'

import { randomUUID } from 'node:crypto'
import { isAgentMemoryOwnerId } from '@/shared/agents/agent-memory'
import { FREE_MEMORY_LIMIT, FREE_PLAN_LIMIT_MESSAGES, freePlanLimitCode } from '@/shared/billing/free-plan-limit-errors'
import type {
  MemoryActor,
  MemoryRecord,
  MemoryRepository,
  MemorySource,
  MemoryType,
} from './MemoryRepository'

/** One memory. A person's longer text becomes many instead (`startImport`). */
const MAX_MEMORY_CONTENT_CHARS = 20_000
const LONG_TEXT_CHARS = 300

export class MemoryService {
  constructor(private readonly repository: MemoryRepository) {}

  get(args: { includeDeleted?: boolean; memoryId: string; userId: string; workspaceId?: string }) {
    return this.repository.get(args)
  }

  list(args: {
    conversationId?: string
    creatorUserId?: string
    includeDeleted?: boolean
    noteId?: string
    scope?: 'owner' | 'workspace'
    updatedSince?: number
    userId: string
    workspaceId?: string
  }) {
    if (args.scope === 'workspace' && !args.workspaceId?.trim()) {
      throw new MemoryServiceError('workspaceId required for workspace memory listing', 400)
    }
    return this.repository.list(args)
  }

  async create(args: {
    actor?: MemoryActor
    clientId?: string
    content: string
    conversationId?: string
    importance?: number
    messageId?: string
    noteId?: string
    source?: string
    tags?: string[]
    turnId?: string
    type?: MemoryType
    userId: string
    workspaceId?: string
  }): Promise<{ count: number; ids: string[]; importId?: string; memory: MemoryRecord | null }> {
    const source = normalizeSource(args.source)
    // What a person pastes can hold any number of facts, so it is split and sorted in the background.
    if (source === 'manual' && args.workspaceId && !isAgentMemoryOwnerId(args.userId) && args.content.trim().length > LONG_TEXT_CHARS) {
      const importId = await this.repository.startImport({
        requestId: args.clientId?.trim() || randomUUID(), text: args.content, userId: args.userId, workspaceId: args.workspaceId,
      })
      return { count: 0, ids: [], importId, memory: null }
    }
    const memory = await this.repository.create({
      ...args, clientId: args.clientId?.trim() || undefined, content: validateRouteContent(args.content), source,
    }).catch((error: unknown) => {
      // Free holds a limited number of memories; say so plainly instead of failing.
      if (freePlanLimitCode(error) === FREE_MEMORY_LIMIT) {
        throw new MemoryServiceError(FREE_PLAN_LIMIT_MESSAGES[FREE_MEMORY_LIMIT], 402, FREE_MEMORY_LIMIT)
      }
      throw error
    })
    return { count: 1, ids: [memory._id], memory }
  }

  async update(args: {
    actor?: MemoryActor
    content: string
    conversationId?: string
    importance?: number
    memoryId: string
    messageId?: string
    noteId?: string
    source?: MemorySource
    tags?: string[]
    turnId?: string
    type?: MemoryType
    userId: string
    workspaceId?: string
  }): Promise<MemoryRecord> {
    const existing = await this.repository.get({
      memoryId: args.memoryId,
      userId: args.userId,
      workspaceId: args.workspaceId,
    })
    if (!existing) throw new MemoryServiceError('Not found', 404)
    const memory = await this.repository.update({
      actor: args.actor ?? existing.actor,
      content: validateRouteContent(args.content),
      conversationId: args.conversationId ?? existing.conversationId,
      importance: args.importance ?? existing.importance,
      memoryId: args.memoryId,
      messageId: args.messageId ?? existing.messageId,
      noteId: args.noteId ?? existing.noteId,
      source: args.source ?? existing.source,
      tags: args.tags ?? existing.tags,
      turnId: args.turnId ?? existing.turnId,
      type: args.type ?? existing.type,
      userId: args.userId,
      workspaceId: args.workspaceId,
    })
    if (!memory) throw new MemoryServiceError('Not found', 404)
    return memory
  }

  async remove(args: { memoryId: string; userId: string; workspaceId?: string }) {
    const result = await this.repository.remove(args)
    if (!result) throw new MemoryServiceError('Not found', 404)
    return result
  }

  /** Freshness bump for a semantic-duplicate write — no reindex needed. */
  async touch(args: { memoryId: string; userId: string; workspaceId?: string }) {
    return this.repository.touch(args)
  }
}

export class MemoryServiceError extends Error {
  constructor(message: string, readonly statusCode: number, readonly code?: string) {
    super(message)
    this.name = 'MemoryServiceError'
  }
}

function validateRouteContent(content: string): string {
  const value = content.trim()
  if (!value) throw new MemoryServiceError('content required', 400)
  if (value.length > MAX_MEMORY_CONTENT_CHARS) {
    throw new MemoryServiceError(`content cannot exceed ${MAX_MEMORY_CONTENT_CHARS} characters`, 413)
  }
  return value
}

function normalizeSource(source: string | undefined): MemorySource {
  return source === 'chat' || source === 'note' || source === 'manual' ? source : 'manual'
}
