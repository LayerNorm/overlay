import 'server-only'

import { logger } from '@/server/observability/logger'
import type {
  DocumentContextBundle,
  DocumentContextFileLoader,
} from '@/server/agent/document-context-builder'
import { fillThreadHistory } from '@/server/chat/thread-memory/fill-history'
import { fitLatestMessage, personalHistoryConverter } from '@/server/chat/thread-memory/personal-history'
import { ConvexThreadMemoryRepository, type ThreadMemoryRepository } from '@/server/chat/thread-memory/ThreadMemoryRepository'
import type { IncomingMention } from '@/server/knowledge/mention-resolver'
import type { UIMessage } from '@/server/ai/sdk'
import { listMemories } from '@/shared/app/app-store'
import { hasInterruptionNotice } from '@/shared/chat/agent-assistant-text'
import type { ThreadHistoryRow, ThreadPosition } from '@/shared/chat/thread-memory'
import {
  parseIndexedAttachmentsFromRequest,
  type IndexedAttachmentRef,
} from '@/shared/knowledge/knowledge-agent-types'
import type {
  ActConversationRepository,
  ActMemoryRow,
  ActPersistedMessage,
  ActSkillRow,
  ConversationId,
} from './ActConversationRepository'
import type { Id } from '../../../convex/_generated/dataModel'

function toUiMessageFromPersisted(message: ActPersistedMessage): UIMessage {
  return {
    id: message._id,
    role: message.role,
    parts: message.parts?.length
      ? message.parts
      : [{ type: 'text' as const, text: message.content ?? '' }],
    ...(message.routedModelId ? { metadata: { routedModelId: message.routedModelId } } : {}),
  }
}

// Token budgets for context components. These keep non-message context
// within explicit limits instead of growing unbounded with skill/memory count.
const MEMORY_CONTEXT_CHAR_BUDGET = 2_000   // ~500 tokens
const SKILL_DIRECTORY_CHAR_BUDGET = 1_500  // ~375 tokens

export function buildMemoryContext(
  memories: ActMemoryRow[],
  profile?: { content: string } | null,
): string {
  const profileContent = profile?.content?.trim()
  if (profileContent) {
    // Compiled profile covers the top ~200 memories synthesized — it replaces
    // the raw top-N list so durable identity/preferences survive retrieval
    // misses. The raw list remains the fallback below when no profile exists.
    const content = profileContent.length > MEMORY_CONTEXT_CHAR_BUDGET
      ? `${profileContent.slice(0, MEMORY_CONTEXT_CHAR_BUDGET - 1).trimEnd()}…`
      : profileContent
    return '\n\nUser context:\n' + content
  }
  if (memories.length === 0) return ''
  const topMemories = memories
    .sort((a, b) => {
      const impA = a.importance ?? 3
      const impB = b.importance ?? 3
      if (impB !== impA) return impB - impA
      const ageA = a.updatedAt ?? 0
      const ageB = b.updatedAt ?? 0
      return ageB - ageA
    })
    .slice(0, 10)

  // Enforce a character budget by truncating the memory context.
  const lines = topMemories.map((m) => `- ${m.content}`)
  let context = lines.join('\n')
  if (context.length > MEMORY_CONTEXT_CHAR_BUDGET) {
    // Truncate at the budget, trying to end on a complete line.
    const truncated = context.slice(0, MEMORY_CONTEXT_CHAR_BUDGET)
    const lastNewline = truncated.lastIndexOf('\n')
    context = (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) + '\n- [additional memories omitted to fit context budget]'
  }
  return '\n\nUser context:\n' + context
}

/**
 * Build a lightweight skill directory (name + description only, no full
 * instructions). The agent can call list_skills to load full instructions
 * on demand when a skill is relevant to the current task.
 */
/** Always present, so an agent without workspace skills still knows how to acquire them. */
export const SELF_VERTICALIZE_CONTEXT =
  '\n\nSkills: for specialized work call find_skills first. If no workspace skill fits well and the task needs specialist or current knowledge, ' +
  'load_skill("builtin:self-verticalize") and follow it to acquire skills (reuse public ones via search_skill_registries, research the rest, test, then save_skill).'

export function buildSkillDirectoryContext(skills: Array<{ name: string; description: string }>): string {
  if (skills.length === 0) return SELF_VERTICALIZE_CONTEXT
  let directory = skills.map((s) => `- ${s.name}: ${s.description}`).join('\n')
  if (directory.length > SKILL_DIRECTORY_CHAR_BUDGET) {
    const truncated = directory.slice(0, SKILL_DIRECTORY_CHAR_BUDGET)
    const lastNewline = truncated.lastIndexOf('\n')
    directory = (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) + '\n- [additional skills omitted to fit context budget]'
  }
  return (
    '\n\nIMPORTANT — User-configured skills are available. Before acting, check whether any skill applies to this task. Call load_skill (or list_skills) to load full instructions for a relevant skill.\n<skill-directory>\n' +
    directory +
    '\n</skill-directory>' +
    SELF_VERTICALIZE_CONTEXT
  )
}

const emptyDocumentContextBundle: DocumentContextBundle = {
  contextText: '',
  hasContent: false,
  totalChars: 0,
}

export type ActTurnContext = {
  autoRetrieval: string
  docContextBundle: DocumentContextBundle
  enabledSkills: ActSkillRow[]
  hasPreloadedDocContext: boolean
  indexedAttachmentList: IndexedAttachmentRef[]
  memoryContext: string
  mentionsContext: string
  skillsContext: string
  sourceCitationMap: Record<string, { kind: 'file' | 'memory' | 'message'; sourceId: string }>
}

type AutoRetrievalBuilder = (args: {
  billing: {
    actorUserId: string
    idempotencyKey: string
    operationId: string
    programmaticSubjectId?: string
    requestFingerprint: string
  }
  userMessage: string
  userId: string
  accessToken?: string
  includeMemories?: boolean
  workspaceId?: string
  workspaceOnly?: boolean
}) => Promise<{
  extension: string
  citations: Record<string, { kind: 'file' | 'memory' | 'message'; sourceId: string }>
}>

export class ActContextService {
  private readonly threadMemory: Pick<ThreadMemoryRepository, 'readHistory'>

  constructor(private readonly deps: {
    repository: ActConversationRepository
    threadMemory?: Pick<ThreadMemoryRepository, 'readHistory'>
    buildAutoRetrievalBundle?: AutoRetrievalBuilder
    loadDocumentFile?: DocumentContextFileLoader
  }) {
    this.threadMemory = deps.threadMemory ?? new ConvexThreadMemoryRepository()
  }

  /**
   * The messages a personal turn sends: what is saved of older ones, the newest that fit the model's window, then this
   * message. With a Convex backend that cannot page the thread yet, it loads the whole chat, as before.
   */
  async buildMessagesForModel(params: {
    conversationId?: ConversationId
    historyBaseModelId?: string
    latestTurnId?: string
    latestUserMessage?: UIMessage
    /** The saved copy of this message, so an agent can look up the rest of one too long to fit. */
    latestUserMessageId?: string
    requestMessages: UIMessage[]
    targetModelId?: string
    userId: string
    workspaceId?: string
    /** Unset while the Convex backend cannot page the thread. */
    budgetTokens?: number
  }): Promise<{ messages: UIMessage[]; summarizeUntil: ThreadPosition | null; replyModelId?: string }> {
    const { conversationId, latestUserMessage: latest } = params
    if (!conversationId) return { messages: params.requestMessages, summarizeUntil: null }
    const replyModelId = params.historyBaseModelId?.trim() || params.targetModelId?.trim() || undefined

    // Read newest first across page boundaries. Regenerations are alternatives
    // to the previous answer, not consecutive assistant messages.
    const answered = new Set<string>()
    const keepLatestReply = (row: Pick<ThreadHistoryRow, 'role' | 'turnId' | 'modelId' | 'status' | 'variantIndex' | 'content'>) => {
      if (row.role !== 'assistant' || !row.turnId) return true
      if (row.status === 'generating' || row.status === 'error') return false
      // Stop settles as completed. Keep an interrupted first answer available
      // for "continue", but do not let a stopped retry supersede it.
      if ((row.variantIndex ?? 0) > 0 && hasInterruptionNotice(row.content)) return false
      const key = JSON.stringify([row.turnId, row.modelId])
      if (answered.has(key)) return false
      answered.add(key)
      return true
    }

    if (params.budgetTokens === undefined || !params.workspaceId) {
      const history = (await this.deps.repository.getMessages({ conversationId, userId: params.userId }))
        .filter((message) => !params.latestTurnId || message.turnId !== params.latestTurnId)
        .filter((message) => !replyModelId || message.role === 'user' || message.modelId === replyModelId)
        .reverse()
        .filter(keepLatestReply)
        .reverse()
        .map(toUiMessageFromPersisted)
      if (!latest) return { messages: history.length > 0 ? history : params.requestMessages, summarizeUntil: null }
      const saved = history.some((message) => message.id === latest.id)
      return { messages: saved ? history : [...history, latest], summarizeUntil: null }
    }

    const scope = { actorUserId: params.userId, workspaceId: params.workspaceId, conversationId }
    const request = latest ? fitLatestMessage(latest, params.latestUserMessageId, params.budgetTokens) : null
    const history = await fillThreadHistory({
      readPage: async (before) => {
        const page = await this.threadMemory.readHistory(scope, {
          ...(replyModelId ? { replyModelId } : {}),
          ...(before ? { before } : {}),
        })
        return { ...page, rows: page.rows.filter(keepLatestReply) }
      },
      converter: personalHistoryConverter({
        skipTurnId: params.latestTurnId,
        skipMessageId: latest?.id,
      }),
      budgetTokens: params.budgetTokens - (request?.tokens ?? 0),
      canLookUp: true,
    })
    logger.info('[conversations/act] history', {
      messages: history.messages.length, estimatedSize: history.tokens, pagesRead: history.pagesRead,
      rowsRead: history.rowsRead, complete: history.complete, summarize: history.summarizeUntil !== null,
    })
    const messages = [
      ...(history.note ? [{ id: 'thread-history', role: 'user' as const, parts: [{ type: 'text' as const, text: history.note }] }] : []),
      ...history.messages,
      ...(request ? [request.message] : []),
    ]
    return {
      messages: messages.length > 0 ? messages : params.requestMessages,
      summarizeUntil: history.summarizeUntil,
      ...(replyModelId ? { replyModelId } : {}),
    }
  }

  async loadTurnContext(args: {
    accessToken?: string
    billingProgrammaticSubjectId?: string
    billingUserId: string
    conversationId?: ConversationId
    indexedAttachments: unknown
    indexedFileNames?: string[]
    latestUserText?: string
    externalContextEnabled?: boolean
    memoryEnabled?: boolean
    mentions?: IncomingMention[]
    requestIdempotencyKey: string
    requestFingerprint: string
    serverSecret: string
    userId: string
    workspaceId?: string
    /**
     * A workspace context (a workspace automation, internal/develop/workspace-and-personal.md): only
     * what the workspace shares is loaded — workspace memories, skills and files — never the person's private ones.
     */
    workspaceOnly?: boolean
  }): Promise<ActTurnContext> {
    const memoryEnabled = args.memoryEnabled !== false
    const workspaceOnly = args.workspaceOnly === true
    const externalContextEnabled = args.externalContextEnabled !== false
    const memoriesTask: Promise<ActMemoryRow[]> = memoryEnabled ? (async () => {
      try {
        const memories = await this.deps.repository.listMemories({
          userId: args.userId,
          workspaceId: args.workspaceId,
          ...(workspaceOnly ? { workspaceOnly: true } : {}),
        })
        return memories || (workspaceOnly ? [] : listMemories(args.userId))
      } catch (_error) {
        return []
      }
    })() : Promise.resolve([])
    const getMemoryProfile = this.deps.repository.getMemoryProfile?.bind(this.deps.repository)
    // The memory profile is the person's own summary: never in a workspace context.
    const memoryProfileTask: Promise<{ content: string } | null> = memoryEnabled && getMemoryProfile && !workspaceOnly
      ? (async () => {
          try {
            return await getMemoryProfile({
              userId: args.userId,
              workspaceId: args.workspaceId,
            })
          } catch (_error) {
            return null
          }
        })()
      : Promise.resolve(null)

    const skillsTask: Promise<ActSkillRow[]> = (async () => {
      try {
        // Load the skill directory (name + description only, no full instructions).
        // This keeps the skill context within a small token budget. The agent
        // can load full instructions on demand via the list_skills tool.
        const directory = await this.deps.repository.listSkillDirectory({
          userId: args.userId, workspaceId: args.workspaceId, ...(workspaceOnly ? { workspaceOnly: true } : {}),
        })
        const enabledDirectory = directory.filter((s) => s.enabled !== false)
        // Return as ActSkillRow-shaped objects with empty instructions so the
        // rest of the pipeline (mentionsContext, etc.) still works.
        return enabledDirectory.map((s) => ({
          _id: s._id as Id<'skills'>,
          name: s.name,
          description: s.description,
          instructions: '', // Not loaded — use list_skills tool on demand
          enabled: s.enabled,
          userId: args.userId,
          createdAt: 0,
          updatedAt: 0,
        }))
      } catch (_error) {
        // Fall back to full skill list if directory query fails; it holds personal skills, so not in a workspace context.
        if (workspaceOnly) return []
        try {
          const allSkills = await this.deps.repository.listSkills({ userId: args.userId })
          return allSkills.filter((s) => s.enabled !== false && s.instructions?.trim())
        } catch (_error2) {
          return []
        }
      }
    })()

    const baseContextTask = Promise.all([
      memoriesTask,
      skillsTask,
      memoryProfileTask,
    ])

    const autoRetrievalTask: Promise<{
      extension: string
      citations: Record<string, { kind: 'file' | 'memory' | 'message'; sourceId: string }>
    }> = (async () => {
      try {
        const buildAutoRetrievalBundle = this.deps.buildAutoRetrievalBundle ?? (async (
          params: Parameters<AutoRetrievalBuilder>[0],
        ) => {
          const knowledge = await import('@/server/knowledge/ask-knowledge-context')
          return await knowledge.buildAutoRetrievalBundle(params)
        })
        const bundle = await buildAutoRetrievalBundle({
          billing: {
            actorUserId: args.billingUserId,
            idempotencyKey: args.requestIdempotencyKey,
            operationId: 'conversation.act.auto-retrieval',
            ...(args.billingProgrammaticSubjectId
              ? { programmaticSubjectId: args.billingProgrammaticSubjectId }
              : {}),
            requestFingerprint: args.requestFingerprint,
          },
          userMessage: args.latestUserText ?? '',
          userId: args.userId,
          ...(args.accessToken ? { accessToken: args.accessToken } : {}),
          includeMemories: memoryEnabled,
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
          ...(workspaceOnly ? { workspaceOnly: true } : {}),
        })
        return { extension: bundle.extension, citations: bundle.citations }
      } catch (_error) {
        return { extension: '', citations: {} }
      }
    })()

    const indexedAttachmentList = parseIndexedAttachmentsFromRequest({
      indexedAttachments: args.indexedAttachments,
      indexedFileNames: args.indexedFileNames,
    })

    const docContextTask =
      this.deps.loadDocumentFile && indexedAttachmentList.length > 0
        ? (async () => {
            const { buildDocumentContextBundle } = await import('@/server/agent/document-context-builder')
            return await buildDocumentContextBundle({
              attachments: indexedAttachmentList,
              userId: args.userId,
              accessToken: args.accessToken,
              loadFile: this.deps.loadDocumentFile!,
              userQuery: args.latestUserText ?? undefined,
            })
          })()
        : Promise.resolve(emptyDocumentContextBundle)

    const [effectiveMemories, enabledSkills, memoryProfile] = await baseContextTask
    const mentionsContextTask = externalContextEnabled
      ? (async () => {
          const { resolveMentionsContext } = await import('@/server/knowledge/mention-resolver')
          return await resolveMentionsContext(args.mentions, {
            userId: args.userId,
            serverSecret: args.serverSecret,
            enabledSkills,
          })
        })()
      : Promise.resolve('')

    const [autoRetrievalBundle, mentionsContext, docContextBundle] =
      await Promise.all([
        autoRetrievalTask,
        mentionsContextTask,
        docContextTask,
      ])

    return {
      autoRetrieval: autoRetrievalBundle.extension,
      docContextBundle,
      enabledSkills,
      hasPreloadedDocContext: docContextBundle.hasContent && docContextBundle.totalChars > 0,
      indexedAttachmentList,
      memoryContext: memoryEnabled ? buildMemoryContext(effectiveMemories, memoryProfile) : '',
      mentionsContext,
      // Use the lightweight skill directory (name + description only) instead
      // of injecting full instructions for every skill into every turn.
      // The agent loads full instructions on demand via the list_skills tool.
      skillsContext: buildSkillDirectoryContext(
        enabledSkills.map((s) => ({ name: s.name, description: s.description ?? '' })),
      ),
      sourceCitationMap: autoRetrievalBundle.citations,
    }
  }
}
