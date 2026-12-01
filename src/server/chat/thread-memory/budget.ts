import 'server-only'

import { getGatewayCatalogModel } from '@/server/ai/gateway/gateway-catalog'
import {
  CONTEXT_TARGET_RATIO,
  CONTEXT_TRIGGER_RATIO,
  FALLBACK_CONTEXT_WINDOW,
} from '@/server/chat/context-compaction-core'
import { deploymentEnv } from '@/server/env/deployment-env'
import { DEFAULT_MAX_OUTPUT_TOKENS } from '@/server/harness/model-port-types'
import { previewHarnessContextBudget } from '@/server/harness/preview-context-budget'

/** The harness's own step instructions, control tools and working state, which are added after history is chosen. */
const HARNESS_STEP_TOKENS = 4_000
/** A prompt already full of instructions and tools still leaves the conversation this share. */
const MIN_HISTORY_RATIO = 0.1

export type ThreadModelLimits = { contextWindow: number; maxOutputTokens: number }

const positive = (value: number | undefined): number | undefined =>
  Number.isSafeInteger(value) && value! > 0 ? value : undefined

/**
 * The model's real limits from the live model catalog. The catalog does not list a person's own provider connections,
 * so they get `FALLBACK_CONTEXT_WINDOW` (128,000 tokens), the default private threads also use.
 */
export async function readThreadModelLimits(modelId: string, actorUserId?: string): Promise<ThreadModelLimits> {
  const catalog = await getGatewayCatalogModel(modelId)
  const model = catalog?.type === 'language' ? catalog : undefined
  const contextWindow = positive(model?.contextWindow) ?? FALLBACK_CONTEXT_WINDOW
  return {
    contextWindow: Math.min(previewHarnessContextBudget(deploymentEnv(), actorUserId) ?? contextWindow, contextWindow),
    maxOutputTokens: Math.min(DEFAULT_MAX_OUTPUT_TOKENS, positive(model?.maxTokens) ?? DEFAULT_MAX_OUTPUT_TOKENS),
  }
}

/**
 * Tokens the conversation may use. From the whole window this takes away:
 * - room for the reply
 * - the instructions and tools
 * - a fifth of the rest for the tool results this run adds
 * The total stays below the point where the harness would start compacting (80%), so a run does not open by summarizing
 * history that was chosen to fit.
 */
export function threadHistoryBudget(limits: ThreadModelLimits, fixedTokens: number): number {
  const usable = limits.contextWindow - Math.min(limits.maxOutputTokens, Math.floor(limits.contextWindow / 4))
  const budget = usable * (CONTEXT_TRIGGER_RATIO - CONTEXT_TARGET_RATIO) - fixedTokens - HARNESS_STEP_TOKENS
  return Math.max(Math.floor(budget), Math.floor(usable * MIN_HISTORY_RATIO))
}
