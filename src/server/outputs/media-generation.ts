import { getOrCreateGateway } from '@/server/ai/gateway/gateway-runtime'
import { logger } from '@/server/observability/logger'
import type { getOverlayServerContext } from '@/server/bootstrap'
import { outputService } from './http'

export function mediaFailure(error: unknown) {
  const fields: string[] = []
  const visit = (value: unknown, depth: number) => {
    if (depth > 5 || fields.length > 32 || !value) return
    if (typeof value === 'string' || typeof value === 'number') fields.push(String(value).slice(0, 2048))
    if (typeof value === 'object') {
      for (const key of ['message', 'value', 'statusCode', 'code', 'cause', 'responseBody', 'data', 'error', 'lastError']) {
        visit((value as Record<string, unknown>)[key], depth + 1)
      }
    }
  }
  visit(error, 0)
  const detail = fields.join(' ')
  if (/risk control|content[_ -]?(policy|filter)|moderation|safety filter/i.test(detail))
    return { status: 400, message: 'The provider declined this request. Try changing the prompt or reference media.' }
  if (/rate.limit|\b429\b/i.test(detail))
    return { status: 429, message: 'This model is busy. Please try again later.' }
  if (/timeout|timed out/i.test(detail))
    return { status: 504, message: 'Generation timed out. Please try again later.' }
  if (/\b400\b|invalid parameter/i.test(detail))
    return { status: 400, message: 'This model rejected the request. Check the prompt and media settings.' }
  return { status: 502, message: 'The provider returned no usable media. Please try again or choose another model.' }
}

function cost(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  return Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null
}

type Policy = ReturnType<typeof getOverlayServerContext>['generationUsagePolicy']

// The result comes directly from the SDK. Never use a cost or generation ID from the client.
export async function recordMediaUsage(policy: Policy, args: {
  userId: string
  workspaceId: string
  programmaticSubjectId?: string
  accessToken?: string
  outputId: string | null
  kind: 'video' | 'image'
  modelId: string
  durationSeconds?: number
  inputTokens?: number
  outputTokens?: number
  result: { providerMetadata: unknown; responses: readonly { headers?: Record<string, string> }[] }
  fallback: () => Promise<number | null>
}) {
  const { userId, workspaceId, programmaticSubjectId, outputId, kind, modelId, durationSeconds, result } = args
  const gateway = (result.providerMetadata as { gateway?: Record<string, unknown> })?.gateway
  const generationId = gateway?.generationId ?? result.responses?.[0]?.headers?.['x-vercel-ai-gateway-generation-id']
  const operationId = 'media.generate-' + kind + ':' + (outputId ?? globalThis.crypto.randomUUID())
  const metadata = { operationId, modelId, ...(durationSeconds ? { durationSeconds } : {}),
    ...(typeof generationId === 'string' ? { generationId } : {}) }
  let providerCostUsd = cost(gateway?.cost)
  if (providerCostUsd === null && typeof generationId === 'string' && generationId.startsWith('gen_')) {
    try {
      const client = await getOrCreateGateway(args.accessToken)
      const info = await client.getGenerationInfo({ id: generationId })
      if (info.id === generationId && info.model === modelId) providerCostUsd = cost(info.totalCost)
    } catch (_error) {
      logger.warn('[media] Gateway cost lookup unavailable', metadata)
    }
  }
  const source = providerCostUsd === null ? 'catalog' : 'gateway'
  if (providerCostUsd === null) providerCostUsd = await args.fallback().catch((_error) => null)
  let recorded = false
  if (providerCostUsd !== null) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await policy.charge({
          userId, workspaceId, programmaticSubjectId, operationId, providerCostUsd,
          usage: { kind: 'generation', modelId, inputTokens: args.inputTokens ?? 0,
            outputTokens: args.outputTokens ?? 0, cachedTokens: 0, ...(durationSeconds ? { durationSeconds } : {}) },
        })
        recorded = true
        break
      } catch (_error) {
        // Retry the same operation ID in case the original write reached the ledger.
      }
    }
  }
  const receipt = { ...metadata, providerCostUsd, source, recorded }
  if (!recorded) logger.error('[media] Delivered output needs usage reconciliation', receipt)
  else logger.info('[media] Recorded delivery', receipt)
  if (outputId) await outputService.update({ userId, outputId, metadata: receipt })
    .catch((_error) => logger.error('[media] Could not save usage receipt', metadata))
}
