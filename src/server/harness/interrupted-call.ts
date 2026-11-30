import type { HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import { INTERRUPTED_MODEL_CALL_PROVIDER } from './harness-diagnostics'
import { applyHarnessOperation, type HarnessExecutionReference } from './state-steps'

/** Whether this call is still open with no billing hold. A real hold must be reconciled, never closed here. */
export function canCloseInterruptedCall(state: HarnessSnapshot, receiptId: string): boolean {
  const reservation = state.modelReservation
  return reservation?.id === receiptId && (!reservation.dispatch || reservation.dispatch.billingReservationId === null)
}

/**
 * Closes a model call that ended before the provider reported any usage, with a failed zero-usage receipt. That also
 * starts the normal retry. Save observed usage first (`saveObservedUsage`): this must never replace it.
 */
export async function closeInterruptedCall(
  reference: HarnessExecutionReference,
  state: HarnessSnapshot,
  call: { receiptId: string; modelId: string; contextWindow: number | null },
): Promise<HarnessSnapshot> {
  return applyHarnessOperation(reference, `interrupted:${call.receiptId}`, {
    type: 'record_receipt', receipt: {
      id: call.receiptId, modelId: state.modelReservation?.dispatch?.modelId ?? call.modelId,
      provider: INTERRUPTED_MODEL_CALL_PROVIDER,
      inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      contextWindow: call.contextWindow, costMicros: 0, costSource: 'catalog', responseFailure: 'provider_error',
    },
  })
}
