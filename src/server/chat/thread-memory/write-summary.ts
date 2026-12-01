import 'server-only'

import { createHash } from 'node:crypto'
import {
  buildSummaryPrompt,
  MIN_SUMMARY_OUTPUT_TOKENS,
} from '@/server/chat/context-compaction-core'
import { createRoomTranscriptFormatter, type AgentRoomParticipant } from '@/server/agents/agent-turn-context'
import type { ActFinishedUsage } from '@/server/conversations/ActUsagePolicy'
import { logger } from '@/server/observability/logger'
import { summarizeErrorForLog } from '@/shared/security/safe-log'
import {
  estimateTextTokens,
  THREAD_SUMMARY_BATCH_MAX_TOKENS,
  THREAD_SUMMARY_MAX_CHARS,
  threadSummaryScopeKey,
  type ThreadHistoryRow,
  type ThreadPosition,
} from '@/shared/chat/thread-memory'
import type { ThreadModelLimits } from './budget'
import type { ThreadMemoryRepository, ThreadScope } from './ThreadMemoryRepository'

/** Extra output for a model that thinks before it writes, as the harness allows. */
const THINKING_TOKENS = 2_048
/** The longest summary to ask for. The actual length follows the model's window. */
const MAX_TARGET_TOKENS = 4_000
/** The prompt around the transcript. */
const PROMPT_TOKENS = 1_000
/** The share of what is left that may be transcript. The rest allows for the size estimate being off. */
const TRANSCRIPT_SHARE = 0.6
const MIN_TRANSCRIPT_TOKENS = 1_000

export type ThreadSummaryRequest = {
  scope: ThreadScope
  kind: 'room' | 'personal'
  /** The personal chat's reading context; see `threadSummaryScopeKey`. */
  replyModelId?: string
  until: ThreadPosition
  /** The run's own model. It already sees this thread, so a summary adds no provider, key or data policy. */
  modelId: string
  billingProgrammaticSubjectId?: string
}

export type ThreadSummaryDependencies = {
  repository: Pick<ThreadMemoryRepository, 'claimSummaryBatch' | 'saveSummary'>
  limits(request: ThreadSummaryRequest): Promise<ThreadModelLimits>
  /**
   * Checks again that this person may use this model here, and that the workspace can pay for it: at least 2% of its
   * budget left, and no spending limit reached. Never estimates or holds a cost. Null means do not spend.
   */
  authorize(request: ThreadSummaryRequest, operationId: string): Promise<{ requiresZeroDataRetention: boolean } | null>
  participants(scope: ThreadScope): Promise<readonly AgentRoomParticipant[]>
  generate(request: ThreadSummaryRequest, call: {
    prompt: string
    targetTokens: number
    maxOutputTokens: number
    requiresZeroDataRetention: boolean
  }): Promise<{ text: string; finished: boolean; usage: Pick<ActFinishedUsage, 'inputTokens' | 'outputTokens' | 'cachedInputTokens' | 'cacheWriteTokens'> }>
  /** Charges the actual cost. Must throw if the charge cannot be recorded. */
  charge(request: ThreadSummaryRequest, operationId: string, usage: Pick<ActFinishedUsage, 'inputTokens' | 'outputTokens' | 'cachedInputTokens' | 'cacheWriteTokens'>): Promise<{ budgetLow: boolean }>
}

function personalLine(row: ThreadHistoryRow): string {
  const files = (row.files ?? []).map(file => `[File: ${file.filename ?? file.mediaType}]`)
  return `${row.role === 'assistant' ? 'Assistant' : 'User'}: ${[row.content, ...files].filter(Boolean).join('\n')}`
}

function summaryLimits(limits: ThreadModelLimits): { targetTokens: number; maxOutputTokens: number; batchTokens: number } {
  const targetTokens = Math.max(MIN_SUMMARY_OUTPUT_TOKENS, Math.min(MAX_TARGET_TOKENS, Math.floor(limits.contextWindow * 0.02)))
  const maxOutputTokens = Math.min(limits.maxOutputTokens, targetTokens + THINKING_TOKENS)
  // The saved summary may have been written by a model with a larger window.
  const room = limits.contextWindow - maxOutputTokens - MAX_TARGET_TOKENS - PROMPT_TOKENS
  return { targetTokens, maxOutputTokens, batchTokens: Math.min(THREAD_SUMMARY_BATCH_MAX_TOKENS, Math.floor(room * TRANSCRIPT_SHARE)) }
}

/**
 * Adds one batch of older messages to a thread's summary. Returns whether to continue with the next batch. Checks come
 * first and the claim next, so nothing is spent on a batch that someone else is writing or that has changed. The charge
 * comes before the save, so a summary is never kept without being paid for. Any failure leaves the saved summary as it
 * is. The turn that asked for it has already started, and it never waits for this.
 */
export async function summarizeThreadBatch(
  request: ThreadSummaryRequest,
  claimId: string,
  dependencies: ThreadSummaryDependencies,
): Promise<boolean> {
  const { scope, replyModelId } = request
  const view = replyModelId ? { replyModelId } : {}
  const { targetTokens, maxOutputTokens, batchTokens } = summaryLimits(await dependencies.limits(request))
  if (batchTokens < MIN_TRANSCRIPT_TOKENS) return false
  // Replaying a batch reuses its charge.
  const operationId = `thread-summary:${createHash('sha256').update(JSON.stringify([
    scope.conversationId, threadSummaryScopeKey({ threadRootMessageId: scope.threadRootMessageId, replyModelId }), claimId,
  ])).digest('hex')}`
  const authorized = await dependencies.authorize(request, operationId)
  if (!authorized) return false
  const batch = await dependencies.repository.claimSummaryBatch(scope, {
    ...view, claimId, until: request.until, maxTokens: batchTokens,
  })
  if (!batch) return false
  if (batch.rows.length === 0) return batch.more

  const format = request.kind === 'room'
    ? createRoomTranscriptFormatter(await dependencies.participants(scope))
    : personalLine
  const transcript = batch.rows.flatMap(row => format(row) ?? []).join('\n\n') || '[These messages have no text.]'
  const prompt = buildSummaryPrompt({
    previousSummary: batch.previousSummary,
    messagesToSummarize: [{ id: 'thread', role: 'transcript', parts: [{ type: 'text', text: transcript }] }],
    targetSummaryTokens: targetTokens,
  })
  let result: Awaited<ReturnType<ThreadSummaryDependencies['generate']>>
  try {
    result = await dependencies.generate(request, {
      prompt, targetTokens, maxOutputTokens, requiresZeroDataRetention: authorized.requiresZeroDataRetention,
    })
  } catch (error) {
    // The claim stays until it expires, so a failing provider is not called again on every turn.
    logger.warn('[thread-memory] summary call failed', {
      conversationId: scope.conversationId, modelId: request.modelId, error: summarizeErrorForLog(error),
    })
    return false
  }
  const { budgetLow } = await dependencies.charge(request, operationId, result.usage)
  const summary = result.text.trim()
  if (!result.finished || !summary || summary.length > THREAD_SUMMARY_MAX_CHARS || /^\s*(user|response) safety\s*:/im.test(summary)) {
    logger.warn('[thread-memory] unusable summary', { conversationId: scope.conversationId, modelId: request.modelId })
    return false
  }
  const saved = await dependencies.repository.saveSummary(scope, { ...view, claimId, summary })
  logger.info('[thread-memory] summary', {
    conversationId: scope.conversationId, saved, messages: batch.rows.length,
    sourceSize: transcript.length, summarySize: summary.length,
  })
  return saved && batch.more && !budgetLow
}
