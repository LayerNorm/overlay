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
import { harnessSummaryInstructions } from '@layernorm/overlay-agent-bridge-protocol'
import { estimateTextTokens } from '@/shared/chat/thread-memory'
import { readThreadModelLimits } from './budget'
import { ConvexThreadMemoryRepository } from './ThreadMemoryRepository'
import type { ThreadSummaryDependencies } from './write-summary'

/** How long one summary call may take. It must end well before its claim does, so a slow call cannot outlive it. */
const SUMMARY_CALL_MS = 2 * 60_000
const REFUSAL = 'Thread summaries are not allowed for this run.'

/** The same checks, payer, credentials and data policy as the run's own model calls. */
export function createThreadSummaryDependencies(): ThreadSummaryDependencies {
  return {
    repository: new ConvexThreadMemoryRepository(),
    limits: request => readThreadModelLimits(request.modelId, request.scope.actorUserId),

    async authorize(request, operationId) {
      const { actorUserId, conversationId, workspaceId } = request.scope
      const { modelId, billingProgrammaticSubjectId: programmaticSubjectId } = request
      const server = getOverlayServerContext()
      const byok = isByokModelId(modelId)
      // Every paid call must be charged, so a model without a known price is never called.
      if (!byok && await calculateLanguageModelTokenCostOrNull(modelId, 0, 0, 0) === null) return null
      const [subject, gate, workspaceOnly] = await Promise.all([
        server.authorizationService.resolveSubject(actorUserId),
        actEntitlementService.gateModelPolicy({ effectiveModelId: modelId, userId: actorUserId, workspaceId, programmaticSubjectId }),
        resolveSharedRoom({ actorUserId, conversationId, workspaceId }),
      ])
      await assertHarnessCapabilities({
        authorization: server.authorizationService, subject, modelId, memoryEnabled: false,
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
    },

    async participants(scope) {
      const participants = await getOverlayServerContext().appData.repositories.conversationCollaboration.listParticipants({
        actorUserId: scope.actorUserId, conversationId: scope.conversationId, workspaceId: scope.workspaceId,
      })
      return participants.map(({ displayName, principalId, principalType }) => ({ displayName, principalId, principalType }))
    },

    async generate(request, call) {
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
        instructions: harnessSummaryInstructions(call.targetTokens),
        prompt: call.prompt,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(SUMMARY_CALL_MS),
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
    },

    async charge(request, operationId, usage) {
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
    },
  }
}
