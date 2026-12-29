import { isAgentMemoryOwnerId } from '@/shared/agents/agent-memory'

/**
 * Paragraph and sentence aware splitting (~300 characters) for long text that is read without a model
 * (`memory-import.ts`). The list API returns one row per memory.
 */
const TARGET_CHARS = 300
const HARD_CAP = 480

/**
 * Splits text into ~TARGET_CHARS segments.
 */
export function splitIntoSentences(text: string): string[] {
  const t = text.trim()
  if (!t.length) return []
  if (t.length <= TARGET_CHARS) return [t]

  // Paragraphs first, then sentences within blocks
  const blocks = t.split(/\n\n+/)
  const sentences: string[] = []
  for (const block of blocks) {
    const b = block.trim()
    if (!b) continue
    const parts = b.split(/(?<=[.!?])\s+/).filter((p) => p.trim())
    if (parts.length > 0) {
      sentences.push(...parts.map((p) => p.trim()))
    } else {
      sentences.push(b)
    }
  }

  const out: string[] = []
  let buf = ''

  const flush = (): void => {
    const s = buf.trim()
    if (s) out.push(s)
    buf = ''
  }

  const pushHardSlices = (s: string): void => {
    for (let i = 0; i < s.length; i += HARD_CAP) {
      out.push(s.slice(i, i + HARD_CAP))
    }
  }

  for (const sent of sentences) {
    if (sent.length > HARD_CAP) {
      flush()
      pushHardSlices(sent)
      continue
    }

    const candidate = buf ? `${buf} ${sent}` : sent
    if (candidate.length <= TARGET_CHARS) {
      buf = candidate
      continue
    }

    if (buf.trim().length >= 40) {
      flush()
    }

    if (sent.length <= TARGET_CHARS) {
      buf = sent
    } else {
      flush()
      buf = sent
    }

    if (buf.length > HARD_CAP) {
      flush()
      pushHardSlices(sent)
      buf = ''
    }
  }
  flush()

  return out.length > 0 ? out : [t.slice(0, TARGET_CHARS)]
}

export type MemoryRowForSidebar = {
  key: string
  memoryId: string
  segmentIndex: number
  content: string
  fullContent: string
  source: string
  type?: 'preference' | 'fact' | 'project' | 'decision' | 'agent'
  importance?: number
  conversationId?: string
  noteId?: string
  messageId?: string
  turnId?: string
  tags?: string[]
  actor?: 'user' | 'agent'
  canDelete: boolean
  /** Only its owner can see it; they may move it to the workspace (one-way). */
  isPrivate: boolean
  creatorEmail?: string
  creatorName: string
  creatorPrincipalId?: string
  creatorUserId: string
  createdAt: number
  updatedAt?: number
}

/** One row per Convex memory for Knowledge / Memories UI (no virtual segments). */
export function memoriesToClientListRows(
  memories: Array<{
    _id: string
    userId: string
    content: string
    source: string
    type?: 'preference' | 'fact' | 'project' | 'decision' | 'agent'
    importance?: number
    conversationId?: string
    noteId?: string
    messageId?: string
    turnId?: string
    tags?: string[]
    actor?: 'user' | 'agent'
    visibility?: 'owner' | 'workspace'
    createdAt: number
    updatedAt?: number
  }>,
  options?: {
    attributionsByUserId?: ReadonlyMap<string, {
      email?: string
      name: string
      principalId?: string
    }>
    viewerUserId?: string
  },
): MemoryRowForSidebar[] {
  return memories.map((m) => {
    const attribution = options?.attributionsByUserId?.get(m.userId)
    return {
      key: m._id,
      memoryId: m._id,
      segmentIndex: 0,
      content: m.content,
      fullContent: m.content,
      source: m.source,
      type: m.type,
      importance: m.importance,
      conversationId: m.conversationId,
      noteId: m.noteId,
      messageId: m.messageId,
      turnId: m.turnId,
      tags: m.tags,
      actor: m.actor,
      // An agent's memories are workspace knowledge and the agent has no UI of
      // its own, so any member of the workspace can prune them. A teammate's
      // memories stay theirs to delete.
      canDelete: options?.viewerUserId === m.userId || isAgentMemoryOwnerId(m.userId),
      isPrivate: m.visibility === 'owner',
      creatorEmail: attribution?.email,
      creatorName: attribution?.name ?? (options?.viewerUserId === m.userId ? 'You' : 'Former member'),
      creatorPrincipalId: attribution?.principalId,
      creatorUserId: m.userId,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    }
  })
}
