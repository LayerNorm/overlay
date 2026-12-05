import 'server-only'

import { z } from 'zod/v3'
import { workspaceExecutionPolicy } from '@/server/billing/WorkspaceExecutionPolicy'
import type { PrivateThreadTier } from '@/server/mcp/private-thread-tools'
import { EXECUTION_ACCESS_MESSAGES } from '@/shared/billing/execution-access'

/**
 * Sent when Overlay Desktop asks for another token for a turn that is already running (internal/develop/private-threads.md).
 * It adds checks and grants nothing: the route still makes all of its own, and the token is an ordinary new one.
 */
export const privateThreadRenewalSchema = z.object({
  /** Who the turn started for. The session may belong to someone else by now. */
  userId: z.string().min(1).max(256),
  /** For Overlay's tools, the tier the turn started with. */
  tier: z.enum(['paid', 'free', 'none']).optional(),
}).strict()
export type PrivateThreadRenewal = z.infer<typeof privateThreadRenewalSchema>

type Refusal = { status: number; code: string; message: string }
type Dependencies = { inspect: (args: { userId: string; workspaceId: string; checkBudget: true }) => Promise<{ access: { canExecute: boolean; state: keyof typeof EXECUTION_ACCESS_MESSAGES } }> }

const production: Dependencies = { inspect: async args => (await workspaceExecutionPolicy()).inspect(args) }

/**
 * Why a running turn may not go on, or null. New turns leave the budget to each model call, which says why it stops.
 * A renewal checks it here too, along with that the same person is signed in and the workspace is on the same terms.
 */
export async function privateThreadRenewalRefusal(args: {
  renewal: PrivateThreadRenewal
  userId: string
  workspaceId: string
  /**
   * The tier now, for Overlay's tools. For model calls, `model` in a paid workspace and `free_model` for Free's own
   * provider connection, which Overlay never charges, so it has no budget to check.
   */
  tier: PrivateThreadTier | 'model' | 'free_model'
}, { inspect }: Dependencies = production): Promise<Refusal | null> {
  const { renewal, userId, workspaceId, tier } = args
  if (renewal.userId !== userId) {
    return { status: 403, code: 'account_changed', message: 'This thread was started from another account. Send a message to continue.' }
  }
  if (tier !== 'model' && tier !== 'free_model' && renewal.tier !== tier) {
    return { status: 402, code: 'plan_changed', message: 'This workspace’s plan changed. Send a message to continue.' }
  }
  if (tier === 'free' || tier === 'none' || tier === 'free_model') return null
  const { access } = await inspect({ userId, workspaceId, checkBudget: true })
  return access.canExecute ? null : { status: 402, code: access.state, message: EXECUTION_ACCESS_MESSAGES[access.state] }
}
