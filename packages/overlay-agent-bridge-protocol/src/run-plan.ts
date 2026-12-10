import { z } from 'zod'

/** The plan a run shows the person. Private threads keep it in the results of their plan tools. */
export const RUN_PLAN_STATUSES = ['pending', 'running', 'blocked', 'done', 'skipped'] as const
export type RunPlanStatus = (typeof RUN_PLAN_STATUSES)[number]
export type RunPlanItem = { id: string; title: string; status: RunPlanStatus }

const planStepUpdate = z.object({
  id: z.string().min(1).max(256),
  status: z.enum(RUN_PLAN_STATUSES),
  skipReason: z.string().max(2_000).optional(),
})
export const runPlanUpdateSchema = planStepUpdate.partial().extend({
  updates: z.array(planStepUpdate).min(2).max(16).optional(),
}).refine(
  input => input.updates
    ? input.id === undefined && input.status === undefined && input.skipReason === undefined
    : input.id !== undefined && input.status !== undefined,
  'Pass one step (id and status) or a list of updates.',
)
export type RunPlanUpdate = z.infer<typeof planStepUpdate>

const PLAN_PARTS = new Set(['tool-harness_set_plan', 'tool-harness_update_step'])

function isItem(value: unknown): value is RunPlanItem {
  if (!value || typeof value !== 'object') return false
  const { id, title, status } = value as Record<string, unknown>
  return typeof id === 'string' && typeof title === 'string' && RUN_PLAN_STATUSES.some(known => known === status)
}

/** The newest plan in a message's parts, or null when none of them changed it. */
export function runPlanFromParts(parts: readonly unknown[]): RunPlanItem[] | null {
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index] as { type?: unknown; state?: unknown; output?: { plan?: unknown } | null }
    if (!PLAN_PARTS.has(String(part.type)) || part.state !== 'output-available') continue
    const plan = part.output?.plan
    if (Array.isArray(plan) && plan.length > 0 && plan.every(isItem)) {
      return plan.map(({ id, title, status }) => ({ id, title, status }))
    }
  }
  return null
}
