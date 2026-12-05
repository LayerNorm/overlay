import { FREE_PLAN_LIMIT_LABELS } from './billing-pricing'

/**
 * Where the Free plan stops adding to the cloud (internal/plans/PRICING_TIERS_PLAN.md). Convex throws the code; every
 * surface shows the message. Storage keeps its own `storage_limit_exceeded` error.
 */
export const FREE_MEMORY_LIMIT = 'FREE_MEMORY_LIMIT'
export const FREE_SYNC_LIMIT = 'FREE_SYNC_LIMIT'
export type FreePlanLimitCode = typeof FREE_MEMORY_LIMIT | typeof FREE_SYNC_LIMIT

export const FREE_PLAN_LIMIT_MESSAGES: Record<FreePlanLimitCode, string> = {
  [FREE_MEMORY_LIMIT]: `Free includes ${FREE_PLAN_LIMIT_LABELS.memories} memories. Delete some, or move to Personal for unlimited memories.`,
  [FREE_SYNC_LIMIT]: `Free syncs up to ${FREE_PLAN_LIMIT_LABELS.syncedThreads} threads. Turn Sync off on another thread, or move to Personal.`,
}

/** The Free limit an error stands for: a `ConvexError` with the code as its data, or an error whose message names it. */
export function freePlanLimitCode(error: unknown): FreePlanLimitCode | null {
  if (!error || typeof error !== 'object') return null
  const data = (error as { data?: unknown }).data
  const message = (error as { message?: unknown }).message
  for (const code of [FREE_MEMORY_LIMIT, FREE_SYNC_LIMIT] as const) {
    if (data === code || (typeof message === 'string' && message.includes(code))) return code
  }
  return null
}
