import { FOLLOW_UP_PART } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { chargeComposerFollowUp, generateComposerFollowUp } from './composer-follow-up-step'

// Run in workflow scope so generation is checkpointed before billing can retry.
export async function prepareComposerFollowUp(
  access: Parameters<typeof generateComposerFollowUp>[0],
  parts: Record<string, unknown>[],
  programmaticSubjectId?: string,
): Promise<Record<string, unknown>[]> {
  const generated = await generateComposerFollowUp(access, parts, programmaticSubjectId)
  if (!generated) return parts

  const { text, receipt } = generated
  await chargeComposerFollowUp(receipt)
  return text ? [...parts, { type: FOLLOW_UP_PART, text }] : parts
}
