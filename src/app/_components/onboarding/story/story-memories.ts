import { overlayAppClient } from '@/shared/app/overlay-app-client'
import type { OnboardingSession } from '@/shared/onboarding/session'
import { onboardingRequestInit } from '../onboarding-client'

let last = { runId: '', text: '', attempt: 0 }

/** Saves pasted context as personal memories. Saving the same text again after a lost reply reuses its request. */
export async function saveContext(session: OnboardingSession, text: string): Promise<string[]> {
  if (last.runId !== session.runId || last.text !== text) last = { runId: session.runId, text, attempt: last.runId === session.runId ? last.attempt + 1 : 1 }
  const saved = await overlayAppClient.memory.create(
    { content: text, source: 'manual', clientId: `onboarding:${session.runId}`, actor: 'user', tags: ['onboarding-import'] },
    onboardingRequestInit(session, `memories-${last.attempt}`),
  )
  if (!saved.ids?.length) throw new Error('No memories were saved. Review your context and try again.')
  // The server checks at most 20 of them when setup moves on.
  return saved.ids.slice(0, 20)
}
