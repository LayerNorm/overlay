import { finalReplySuggestions, finalReplyText } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'

export function needsComposerFollowUp(
  turn: { interactive?: boolean; sharedRoom?: boolean; status: string; modelId: string },
  delivery: { parts: Record<string, unknown>[]; routedModelId?: string | null },
): boolean {
  return turn.interactive === true && !turn.sharedRoom && turn.status === 'completed'
    && !isByokModelId(turn.modelId) && !isByokModelId(delivery.routedModelId ?? '')
    && !finalReplySuggestions(delivery.parts).length && Boolean(finalReplyText(delivery.parts))
}
