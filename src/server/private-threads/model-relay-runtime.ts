import 'server-only'

import type { LanguageModelV4 } from '@ai-sdk/provider'
import { after } from 'next/server'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import { getGatewayLanguageModel } from '@/server/ai/gateway/ai-gateway'
import { getGatewayCatalogModel } from '@/server/ai/gateway/gateway-catalog'
import { getGatewayModelId } from '@/server/ai/gateway/gateway-runtime'
import { calculateLanguageModelTokenCostOrNull } from '@/server/ai/gateway/live-model-pricing'
import { chargeProviderUsage, ensureProviderBudgetNotLow, getPayerEntitlements } from '@/server/billing/billing-runtime'
import { getOverlayServerContext } from '@/server/bootstrap'
import { resolveAuthorizedModelIds } from '@/server/ai/model-policy-authority'
import { ActConversationServiceError } from '@/server/conversations/ActEntitlementService'
import { actEntitlementService } from '@/server/conversations/http'
import { WorkspaceExecutionError, workspaceExecutionPolicy } from '@/server/billing/WorkspaceExecutionPolicy'
import { EXECUTION_ACCESS_MESSAGES } from '@/shared/billing/execution-access'
import { logger } from '@/server/observability/logger'
import { assertUserCanUseByokModel, getLanguageModel } from '@/server/ai/model-runtime'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { getModel, modelSupportsZeroDataRetention } from '@/shared/ai/gateway/model-data'
import { agentConnectionScope, newPrivateModelOperationId, type PrivateModelClaims, type PrivateModelRelayDependencies } from './model-relay'

const subject = (agentId: string) => `agent:${agentId}`
/** Why a workspace can't use Overlay's servers here: no plan (use a key on the computer), or a billing problem to fix. */
export async function privateModelAccessRefusal(claims: Pick<PrivateModelClaims, 'userId' | 'workspaceId'>) {
  const { access } = await (await workspaceExecutionPolicy()).inspect({ ...claims, checkBudget: false })
  if (access.canExecute) return null
  if (access.state === 'subscription_required') return PAID_ONLY
  return { ok: false, status: 402, code: access.state, message: EXECUTION_ACCESS_MESSAGES[access.state] } as const
}

/** How much the model can read at once, so the computer knows when to summarize. Connections aren't in the catalog. */
export async function catalogContextWindow(modelId: string): Promise<number | null> {
  const model = isByokModelId(modelId) ? null : await getGatewayCatalogModel(modelId).catch((_error) => null)
  const window = model?.type === 'language' ? model.contextWindow : undefined
  return Number.isSafeInteger(window) && window! > 0 ? window! : null
}

const PAID_ONLY = { ok: false, status: 402, code: 'paid_plan_required', message: 'Overlay’s models and connected providers in private threads need a paid workspace. Use an API key saved on this computer instead.' } as const

const NO_PERMISSION = { ok: false, status: 403, code: 'model_not_allowed', message: 'You don’t have permission to use this agent’s model.' } as const

/** The workspace has under 2% of its budget left, the data retention setting refuses the model, and so on. */
function refusalFrom(error: unknown) {
  if (!(error instanceof ActConversationServiceError || error instanceof WorkspaceExecutionError)) throw error
  const { error: code, message } = error.payload
  return {
    ok: false as const,
    status: error.statusCode,
    code: typeof code === 'string' ? code : 'not_allowed',
    message: typeof message === 'string' ? message : 'This model can’t run right now.',
  }
}

async function mayUseModel(userId: string, modelId: string): Promise<boolean> {
  const authorization = getOverlayServerContext().authorizationService
  const subject = await authorization.resolveSubject(userId)
  return (await authorization.checkResolvedCatalogResourceAccess({
    capability: 'models.use', resourceId: modelId, resourceType: 'model', subject,
  })).allowed
}

/**
 * A provider connection runs with the same checks as the agent's cloud turns: the connection must still be usable by
 * this person, and a workspace agent may use only the workspace's connections.
 */
async function connectionModel(claims: PrivateModelClaims, modelId: string, scope: { workspaceOnly: boolean }): Promise<LanguageModelV4> {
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
    const agent = await getOverlayServerContext().workspaceAgentService.get({
      actorUserId: claims.userId, workspaceId: claims.workspaceId, agentId: claims.agentId,
    })
    const scope = agentConnectionScope(agent, modelId)
    if (!scope) return null
    if (isByokModelId(modelId)) {
      return { model: await connectionModel(claims, modelId, scope), limits: { maxOutputTokens: null, zeroDataRetention: false } }
    }
    // Only Overlay's own chat models, never an arbitrary gateway id.
    if (!getModel(modelId)) return null
    const catalog = await getGatewayCatalogModel(modelId)
    const limit = catalog?.type === 'language' ? catalog.maxTokens : undefined
    return {
      model: await getGatewayLanguageModel(modelId) as unknown as LanguageModelV4,
      limits: {
        maxOutputTokens: Number.isSafeInteger(limit) && limit! > 0 ? limit! : null,
        zeroDataRetention: modelSupportsZeroDataRetention(modelId),
      },
    }
  },

  async admit(claims, modelId) {
    // Paid workspaces only: the free tier runs private threads on keys saved on the computer.
    const refused = await privateModelAccessRefusal({ userId: claims.userId, workspaceId: claims.workspaceId })
    if (refused) return refused
    if (!await mayUseModel(claims.userId, modelId)) return NO_PERMISSION
    const programmaticSubjectId = subject(claims.agentId)
    const gate = { effectiveModelId: modelId, userId: claims.userId, workspaceId: claims.workspaceId, programmaticSubjectId }
    try {
      if (isByokModelId(modelId)) {
        // The provider bills the call, but like cloud turns it needs at least 2% of the workspace's budget.
        await actEntitlementService.gateModelAccess(gate)
        return { ok: true }
      }
      const { runtimeEntitlements } = await actEntitlementService.gateModelPolicy(gate)
      if (!(await resolveAuthorizedModelIds({ entitlements: runtimeEntitlements })).chat.has(modelId)) return NO_PERMISSION
    } catch (error) {
      return refusalFrom(error)
    }
    const entitlements = await getPayerEntitlements({ userId: claims.userId, workspaceId: claims.workspaceId, programmaticSubjectId })
    if (!entitlements) return PAID_ONLY
    const check = await ensureProviderBudgetNotLow({
      userId: claims.userId,
      entitlements,
      kind: 'agent',
      modelId,
      operationId: 'private-thread-model',
      workspaceId: claims.workspaceId,
      programmaticSubjectId,
    }).catch(refusalFrom)
    if (check.ok) return { ok: true }
    if ('message' in check) return check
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

  keepAlive(settled) {
    after(() => settled)
  },

  log(message, details) {
    logger.error(message, details)
  },
}
