import { generateObject, NoObjectGeneratedError, type FlexibleSchema } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { ActionCtx } from '../_generated/server'
import { normalizeOpenAiCompatibleBaseUrl } from '../../src/shared/ai/gateway/openai-compatible-base-url'
import { calculateGatewayLanguageModelCostOrNull } from './gatewayCatalogPricing'
import { chargeProviderUsageDirect, checkProviderBudget } from './providerBudgetCharge'
import { applyMarkupToDollars } from './usageMarkup'

// A plain helper for the node-runtime memory actions; it defines no functions.

/** The small model that reads text into memories. */
export function memoryModelId(): string {
  return process.env.OVERLAY_MEMORY_EXTRACTION_MODEL_ID?.trim() || 'google/gemini-2.5-flash-lite'
}

export type BilledGeneration<T> =
  | { status: 'ok'; object: T }
  | { status: 'already_processed' }
  | { status: 'unavailable'; reason: string }
  | { status: 'error' }

/**
 * Budget check (under 2% refuses; nothing is held) → generateObject → direct charge of the actual cost. The operation id
 * keeps a retried call from being charged or redone.
 */
export async function generateBilledObject<T>(ctx: ActionCtx, args: {
  payer: { userId: string; workspaceId?: string; programmaticSubjectId?: string }
  chargeOperationId: string
  modelId: string
  instructions: string
  prompt: string
  maxOutputTokens: number
  schema: FlexibleSchema<T>
}): Promise<BilledGeneration<T>> {
  const serverSecret = process.env.INTERNAL_API_SECRET
  const apiKey = process.env.AI_GATEWAY_API_KEY
  if (!serverSecret || !apiKey) return { status: 'unavailable', reason: 'background_budget_exhausted' }
  const budget = await checkProviderBudget(ctx, { ...args.payer, operationId: args.chargeOperationId })
  if (budget.alreadyCharged) return { status: 'already_processed' }
  if (!budget.allowed) return { status: 'unavailable', reason: 'background_budget_exhausted' }

  // Charges what the provider reported; a call with no reported usage charges nothing.
  const charge = async (usage: { inputTokens?: number; outputTokens?: number } | undefined) => {
    const inputTokens = usage?.inputTokens, outputTokens = usage?.outputTokens
    if (!Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(outputTokens) || inputTokens! < 0 || outputTokens! < 0) return
    const providerCostUsd = await calculateGatewayLanguageModelCostOrNull(ctx, args.modelId, inputTokens!, 0, outputTokens!)
    if (providerCostUsd === null) {
      console.error('[billedGeneration] missing pricing; nothing was charged', args.modelId)
      return
    }
    await chargeProviderUsageDirect(ctx, {
      serverSecret,
      ...args.payer,
      operationId: args.chargeOperationId,
      costCents: applyMarkupToDollars({ providerCostUsd }),
      event: { type: 'generation', modelId: args.modelId, inputTokens: inputTokens!, outputTokens: outputTokens!, providerCostUsd },
    })
  }
  const chargeQuietly = (usage: Parameters<typeof charge>[0]) =>
    charge(usage).catch((error: unknown) => console.error('[billedGeneration] charge failed', error))

  const gateway = createOpenAICompatible({
    name: 'gateway', apiKey, baseURL: normalizeOpenAiCompatibleBaseUrl(process.env.AI_GATEWAY_URL),
  })
  try {
    const result = await generateObject({
      model: gateway(args.modelId),
      // erased to FlexibleSchema — a generic zod param breaks InferSchema
      schema: args.schema as FlexibleSchema<unknown>,
      instructions: args.instructions,
      messages: [{ role: 'user', content: args.prompt }],
      maxOutputTokens: args.maxOutputTokens,
    }) as { object: T; usage?: { inputTokens?: number; outputTokens?: number } }
    await chargeQuietly(result.usage)
    return { status: 'ok', object: result.object }
  } catch (error) {
    // The answer was refused after the model did the work: charge what it used, and never save the answer.
    if (NoObjectGeneratedError.isInstance(error)) await chargeQuietly(error.usage)
    console.error('[billedGeneration] generation failed', args.chargeOperationId, error instanceof Error ? error.name : 'unknown')
    return { status: 'error' }
  }
}
