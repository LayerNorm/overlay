import type { MemoryEntry } from '@/features/knowledge/hooks/useMemoryImports'
import type { OnboardingSession } from '@/shared/onboarding/session'

let last = { runId: '', text: '', id: '' }

/** Names an onboarding import. Sending the same text again after a lost reply reuses the name, so it is added once. */
export function memoryRequestId(session: OnboardingSession, { text }: MemoryEntry): string {
  if (last.runId !== session.runId || last.text !== text) last = { runId: session.runId, text, id: `onboarding:${session.runId}:${crypto.randomUUID()}` }
  return last.id
}
