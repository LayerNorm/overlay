import type { HarnessPolicy } from '@overlay/agent-runtime/harness-state'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'

export type PersonalHarnessBudget = { durationMs?: number }

const DAY_MS = 24 * 60 * 60 * 1_000

/** How a run pays for its model: the person's own connection, the workspace's funds, or nothing. */
export function harnessSpendingMode(input: { modelId: string; paid: boolean }): 'workspace' | 'external' | 'none' {
  if (isByokModelId(input.modelId)) return 'external'
  return input.paid ? 'workspace' : 'none'
}

export function personalHarnessPolicy(input: {
  actorUserId: string
  workspaceId: string
  allowedToolIds: string[]
  modelId: string
  paid: boolean
  createdAt: number
  budget?: PersonalHarnessBudget
}): HarnessPolicy {
  const durationMs = input.budget?.durationMs ?? DAY_MS
  if (!Number.isSafeInteger(durationMs) || durationMs < 30_000
    || !Number.isSafeInteger(input.createdAt) || input.createdAt < 0) {
    throw new Error('Invalid personal harness budget.')
  }
  return {
    publicProgressVersion: 1,
    publicStreamVersion: 1,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    executionPolicyVersion: 2,
    spendingMode: harnessSpendingMode({ modelId: input.modelId, paid: input.paid }),
    allowedToolIds: [...new Set(input.allowedToolIds)].sort(),
    requiresPlan: false,
    deadlineAt: input.createdAt + DAY_MS,
    // Only a deadline the person set explicitly; there is no per-task spending limit.
    ...(input.budget?.durationMs !== undefined ? { taskDeadlineAt: input.createdAt + durationMs } : {}),
    maxCostMicros: 0,
  }
}
