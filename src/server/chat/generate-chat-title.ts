import 'server-only'

import { logger } from '@/server/observability/logger'
import { getOverlayServerContext } from '@/server/bootstrap'
import { generateText } from '@/server/ai/sdk'
import { getLanguageModel } from '@/server/ai/model-runtime'
import { fallbackChatTitle, sanitizeChatTitle } from '@/shared/chat/chat-title'
import { isPaidPlan, type Entitlements } from '@overlay/billing'
import { extractTitle } from '@/server/app-api/v1/generate-title/extract-title'
import { runTitleAttempts } from '@/server/app-api/v1/generate-title/title-attempts'
import { buildTitleRequest } from '@/server/app-api/v1/generate-title/title-request'

const TITLE_MODEL_ID = 'z-ai/glm-5.3-flash'
const FALLBACK_TITLE = 'New Chat'
const MAX_OUTPUT_TOKENS = 2048

const TITLE_INSTRUCTIONS =
  'You write short chat titles. Reply with the title only: 3 to 6 words, natural title case, ' +
  'no surrounding quotes, no trailing punctuation, no preamble. Capture the actual topic, not the first words.'

type ChatUsagePolicy = ReturnType<typeof getOverlayServerContext>['chatUsagePolicy']

export type ChatTitleRequest = {
  text: string
  userId: string
  workspaceId: string
  /** Absent for server-started threads (Slack), where the model runs on the user's behalf. */
  accessToken?: string
  programmaticSubjectId?: string
  signal?: AbortSignal
}

/**
 * A short title for a thread from its first message: the title model on paid plans, the first words otherwise or when
 * the model fails. Used by the web's generate-title route and by threads the server starts itself, such as Slack's.
 */
export async function generateChatTitle(request: ChatTitleRequest): Promise<string> {
  const fallback = fallbackChatTitle(request.text)
  const { chatUsagePolicy } = getOverlayServerContext()
  const entitlements = await chatUsagePolicy.getEntitlements({
    programmaticSubjectId: request.programmaticSubjectId,
    userId: request.userId,
    workspaceId: request.workspaceId,
  })
  if (!entitlements || !isPaidPlan(entitlements)) return fallback

  const { prompt, estimatedInputTokens } = buildTitleRequest(request.text, TITLE_INSTRUCTIONS)
  const outcome = await runTitleAttempts(
    (abortSignal) => generateTitleWithModel({ abortSignal, chatUsagePolicy, entitlements, estimatedInputTokens, prompt, request }),
    {
      maxAttempts: 1,
      budgetMs: 12_000,
      signal: request.signal,
      onError: (error) => logger.warn('[ChatTitle][server] Title model failed', { modelId: TITLE_MODEL_ID, error }),
    },
  )
  return outcome.title ?? fallback
}

async function generateTitleWithModel({
  abortSignal,
  chatUsagePolicy,
  entitlements,
  estimatedInputTokens,
  prompt,
  request,
}: {
  abortSignal: AbortSignal
  chatUsagePolicy: ChatUsagePolicy
  entitlements: Entitlements
  estimatedInputTokens: number
  prompt: string
  request: ChatTitleRequest
}): Promise<string | null> {
  const { userId, workspaceId, programmaticSubjectId } = request
  const modelId = TITLE_MODEL_ID
  const check = await chatUsagePolicy.ensureBudgetNotLow({
    entitlements,
    modelId,
    operationId: 'chat.generate-title',
    programmaticSubjectId,
    userId,
    workspaceId,
  })
  if (!check.ok) return null

  abortSignal.throwIfAborted()
  const languageModel = await getLanguageModel(modelId, request.accessToken, userId, { workspaceId })
  abortSignal.throwIfAborted()
  // A failed call charges nothing.
  const result = await generateText({
    abortSignal,
    model: languageModel,
    instructions: TITLE_INSTRUCTIONS,
    temperature: 0.2,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxRetries: 0,
    prompt,
  })

  const sanitizedTitle = sanitizeChatTitle(extractTitle(result.text ?? ''), FALLBACK_TITLE)
  if (sanitizedTitle === FALLBACK_TITLE) {
    logger.warn('[ChatTitle][server] Model returned an empty title', {
      stopCause: result.finishReason,
      modelId,
      thinkingChars: result.reasoningText?.length ?? 0,
      textLength: result.text?.length ?? 0,
    })
  }

  const usage = result.usage as { inputTokens?: number; outputTokens?: number } | undefined
  await chatUsagePolicy.recordFinishedUsage({
    inputTokens: usage?.inputTokens ?? estimatedInputTokens,
    modelId,
    operationId: `chat.generate-title:${globalThis.crypto.randomUUID()}`,
    outputTokens: usage?.outputTokens ?? MAX_OUTPUT_TOKENS,
    programmaticSubjectId,
    userId,
    workspaceId,
  }).catch((error) => logger.error('[ChatTitle][server] Failed to record usage', error))

  return sanitizedTitle === FALLBACK_TITLE ? null : sanitizedTitle
}
