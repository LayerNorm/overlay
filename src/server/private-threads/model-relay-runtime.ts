import 'server-only'

import type { LanguageModelV4 } from '@ai-sdk/provider'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import { getGatewayLanguageModel } from '@/server/ai/gateway/ai-gateway'
import { getGatewayModelId } from '@/server/ai/gateway/gateway-runtime'
import { calculateLanguageModelTokenCostOrNull } from '@/server/ai/gateway/live-model-pricing'
import { chargeProviderUsage, ensureProviderBudgetNotLow, getPayerEntitlements } from '@/server/billing/billing-runtime'
import { getOverlayServerContext } from '@/server/bootstrap'
import { privateThreadTier } from '@/server/mcp/private-thread-tools'
import { logger } from '@/server/observability/logger'
import { assertUserCanUseByokModel, getLanguageModel } from '@/server/ai/model-runtime'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { getModel } from '@/shared/ai/gateway/model-data'
import { agentConnectionScope, newPrivateModelOperationId, type PrivateModelClaims, type PrivateModelRelayDependencies } from './model-relay'

const subject = (agentId: string) => `agent:${agentId}`
const PAID_ONLY = { ok: false, status: 402, code: 'paid_plan_required', message: 'Overlay’s models and connected providers in private threads need a paid workspace. Use an API key saved on this computer instead.' } as const

/**
 * A provider connection runs exactly as it does for the agent's cloud turns, with the same checks: the connection must
 * still be usable by this person, and a workspace agent may use only the workspace's connections.
 */
async function connectionModel(claims: PrivateModelClaims, modelId: string): Promise<LanguageModelV4 | null> {
  const agent = await getOverlayServerContext().workspaceAgentService.get({
    actorUserId: claims.userId, workspaceId: claims.workspaceId, agentId: claims.agentId,
  })
  const scope = agentConnectionScope(agent, modelId)
  if (!scope) return null
  await assertUserCanUseByokModel(modelId, claims.userId, claims.workspaceId, scope)
  const model = await getLanguageModel(modelId, undefined, claims.userId, { workspaceId: claims.workspaceId })
  return wrapLanguageModel({
    model: model as LanguageModelV4, middleware: extractReasoningMiddleware({ tagName: 'think' }),
  }) as LanguageModelV4
}

/** The relay as production runs it: Overlay's model gateway, workspace billing and the agent's spend subject. */
export const privateModelRelayDependencies: PrivateModelRelayDependencies = {
  async isMember(userId, workspaceId) {
    return await getOverlayServerContext().workspaceService.resolveActiveWorkspace(userId, workspaceId).then(() => true, (_error) => false)
  },

  async resolveModel(claims, modelId) {
    if (isByokModelId(modelId)) return await connectionModel(claims, modelId)
    // Only Overlay's own chat models, never an arbitrary gateway id.
    if (!getModel(modelId)) return null
    return await getGatewayLanguageModel(modelId) as unknown as LanguageModelV4
  },

  async admit(claims, modelId) {
    // Paid workspaces only: the free tier runs private threads on keys saved on the computer.
    if (await privateThreadTier(claims).catch((_error) => 'none' as const) !== 'paid') return PAID_ONLY
    // The person's provider pays for its calls, so the workspace's budget doesn't limit them (as in cloud turns).
    if (isByokModelId(modelId)) return { ok: true }
    const programmaticSubjectId = subject(claims.agentId)
    const entitlements = await getPayerEntitlements({ userId: claims.userId, workspaceId: claims.workspaceId, programmaticSubjectId })
      .catch((_error) => null)
    if (!entitlements) return PAID_ONLY
    const check = await ensureProviderBudgetNotLow({
      userId: claims.userId,
      entitlements,
      kind: 'agent',
      modelId,
      operationId: 'private-thread-model',
      workspaceId: claims.workspaceId,
      programmaticSubjectId,
    })
    if (check.ok) return { ok: true }
    const message = typeof check.payload.message === 'string' ? check.payload.message : 'Less than 2% of the workspace budget is left.'
    return { ok: false, status: check.status, code: check.code, message }
  },

  async charge(claims, modelId, usage, reportedCostUsd) {
    const catalogCostUsd = await calculateLanguageModelTokenCostOrNull(
      getGatewayModelId(modelId), usage.inputTokens, usage.cacheReadTokens, usage.outputTokens, usage.cacheWriteTokens,
    )
    const providerCostUsd = catalogCostUsd ?? reportedCostUsd
    if (providerCostUsd === null) {
      logger.warn('[private-thread-model] no price for model; usage not charged', { modelId: modelId.slice(0, 120) })
      return
    }
    await chargeProviderUsage({
      userId: claims.userId,
      workspaceId: claims.workspaceId,
      programmaticSubjectId: subject(claims.agentId),
      operationId: newPrivateModelOperationId(),
      providerCostUsd,
      usage: {
        kind: 'agent',
        modelId,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cacheReadTokens,
      },
    })
  },

  log(message, details) {
    logger.error(message, details)
  },
}
