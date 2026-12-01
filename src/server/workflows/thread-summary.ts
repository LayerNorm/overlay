import { getWorkflowMetadata } from 'workflow'
import { start } from 'workflow/api'
import type { ThreadSummaryRequest } from '@/server/chat/thread-memory/write-summary'
import { THREAD_SUMMARY_MAX_BATCHES } from '@/shared/chat/thread-memory'

async function summarizeThreadBatchStep(request: ThreadSummaryRequest, claimId: string): Promise<boolean> {
  'use step'
  const [{ summarizeThreadBatch }, { createThreadSummaryDependencies }] = await Promise.all([
    import('@/server/chat/thread-memory/write-summary'), import('@/server/chat/thread-memory/summary-dependencies'),
  ])
  return await summarizeThreadBatch(request, claimId, createThreadSummaryDependencies())
}

// A failed batch is not retried, because it may already have paid for a model call. The next turn tries again.
summarizeThreadBatchStep.maxRetries = 0

/** Adds older messages to a thread's summary, a few batches at a time (internal/develop/thread-memory.md). */
export async function threadSummaryWorkflow(request: ThreadSummaryRequest) {
  'use workflow'
  const { workflowRunId } = getWorkflowMetadata()
  for (let batch = 0; batch < THREAD_SUMMARY_MAX_BATCHES; batch += 1) {
    if (!await summarizeThreadBatchStep(request, `${workflowRunId}:${batch}`)) return
  }
}

/** Starts the summary in the background. If it cannot start, the turn still runs, and the next turn tries again. */
export async function startThreadSummary(request: ThreadSummaryRequest): Promise<void> {
  try {
    await start(threadSummaryWorkflow, [request])
  } catch (error) {
    const [{ logger }, { summarizeErrorForLog }] = await Promise.all([
      import('@/server/observability/logger'), import('@/shared/security/safe-log'),
    ])
    logger.warn('[thread-memory] could not start a summary', {
      conversationId: request.scope.conversationId, error: summarizeErrorForLog(error),
    })
  }
}
