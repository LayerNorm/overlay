import 'server-only'

import { assertHarnessCapabilities, assertHarnessModelAllowed } from '@/server/harness/shared-access-checks'
import { prepareHarnessModelCallOptions } from '@/server/harness/model-call-options'
import { resolveSharedRoom } from '@/server/agents/shared-room'
import { calculateLanguageModelTokenCostOrNull } from '@/server/ai/gateway/live-model-pricing'
import { getLanguageModel, isSubscriptionModelForUser } from '@/server/ai/model-runtime'
import { generateText } from '@/server/ai/sdk'
import { getOverlayServerContext } from '@/server/bootstrap'
import { actEntitlementService } from '@/server/conversations/http'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { estimateTextTokens } from '@/shared/chat/thread-memory'
import type { ActFinishedUsage } from '@/server/conversations/ActUsagePolicy'

type Request = {
  /** Without a conversation the call is about the person's own data, such as their imported chats. */
  scope: { actorUserId: string; workspaceId: string; conversationId?: string }
  modelId: string
  billingProgrammaticSubjectId?: string
}
type Usage = Pick<ActFinishedUsage, 'inputTokens' | 'outputTokens' | 'cachedInputTokens' | 'cacheWriteTokens'>
const REFUSAL = 'Background model calls are unavailable.'

export async function authorizeBackground(
  request: Request, operationId: string,
  /** `usesMemory`: the call reads the person's saved memories, so their role must allow it. */
  { toolName, usesMemory = false }: { toolName?: 'gmail_draft_automation'; usesMemory?: boolean } = {},
) {
  const { actorUserId, conversationId, workspaceId } = request.scope
  const { modelId, billingProgrammaticSubjectId: programmaticSubjectId } = request
  const server = getOverlayServerContext()
  const byok = isByokModelId(modelId)
  // Every paid call must be charged, so a model without a known price is never called.
  if (!byok && await calculateLanguageModelTokenCostOrNull(modelId, 0, 0, 0) === null) return null
  const [subject, gate, workspaceOnly] = await Promise.all([
    server.authorizationService.resolveSubject(actorUserId),
    actEntitlementService.gateModelPolicy({ effectiveModelId: modelId, userId: actorUserId, workspaceId, programmaticSubjectId }),
    toolName || !conversationId ? false : resolveSharedRoom({ actorUserId, conversationId, workspaceId }),
  ])
  await assertHarnessCapabilities({
    authorization: server.authorizationService, subject, modelId, toolName, memoryEnabled: usesMemory,
    refusal: REFUSAL, modelRefusal: REFUSAL,
  })
  await assertHarnessModelAllowed({
    modelId, userId: actorUserId, workspaceId, entitlements: gate.runtimeEntitlements, workspaceOnly, refusal: REFUSAL,
  })
  if (!byok) {
    const budget = await server.chatUsagePolicy.ensureBudgetNotLow({
      entitlements: gate.runtimeEntitlements, modelId, operationId, userId: actorUserId, workspaceId, programmaticSubjectId,
    })
    if (!budget.ok) return null
  }
  return { requiresZeroDataRetention: gate.appSettings?.onlyAllowZdrModels === true }
}

export async function generateBackground(request: Request, call: {
  prompt: string; maxOutputTokens: number; requiresZeroDataRetention: boolean
}, instructions: string) {
  const { actorUserId, conversationId, workspaceId } = request.scope
  const [model, subscription, prepared] = await Promise.all([
    getLanguageModel(request.modelId, undefined, actorUserId, { workspaceId, sessionId: conversationId }),
    isSubscriptionModelForUser(request.modelId, actorUserId, workspaceId),
    prepareHarnessModelCallOptions({
      modelId: request.modelId, requiresZeroDataRetention: call.requiresZeroDataRetention,
      options: { prompt: [], maxOutputTokens: call.maxOutputTokens },
    }),
  ])
  const result = await generateText({
    model,
    instructions,
    prompt: call.prompt,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(120_000),
    // Subscriptions reject an output limit.
    ...(subscription ? {} : { maxOutputTokens: call.maxOutputTokens }),
    ...(prepared.options.providerOptions ? { providerOptions: prepared.options.providerOptions } : {}),
  })
  const { inputTokens, outputTokens, inputTokenDetails } = result.usage
  return {
    text: result.text,
    finished: result.finishReason === 'stop',
    usage: {
      // A provider that reports no usage still did the work, as for other background calls.
      inputTokens: inputTokens ?? estimateTextTokens(call.prompt),
      outputTokens: outputTokens ?? estimateTextTokens(result.text),
      cachedInputTokens: inputTokenDetails?.cacheReadTokens ?? 0,
      cacheWriteTokens: inputTokenDetails?.cacheWriteTokens ?? 0,
    },
  }
}

export async function chargeBackground(request: Request, operationId: string, usage: Usage) {
  const { actorUserId, workspaceId } = request.scope
  const server = getOverlayServerContext()
  if (isByokModelId(request.modelId)) {
    // The person's or workspace's own provider account paid. Only the usage is recorded.
    await server.appData.repositories.usage.recordBatch({
      userId: actorUserId, workspaceId, operationId,
      events: [{
        kind: 'agent', modelId: request.modelId, countAsRequest: false, costCents: 0,
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cachedTokens: usage.cachedInputTokens,
        occurredAt: Date.now(), metadata: { costSource: 'external' },
      }],
    })
    return { budgetLow: false }
  }
  const { budgetLow } = await server.chatUsagePolicy.recordFinishedUsage({
    ...usage, userId: actorUserId, workspaceId, modelId: request.modelId, operationId,
    ...(request.billingProgrammaticSubjectId ? { programmaticSubjectId: request.billingProgrammaticSubjectId } : {}),
    countAsRequest: false, requireRecorded: true,
  })
  return { budgetLow }
}
