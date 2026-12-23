import AsyncStorage from '@react-native-async-storage/async-storage'

/**
 * Permission to send what a person shares to outside AI providers (App Review guideline 5.1.2(i)). Asked once per
 * account on this device, before any screen that can reach a model. Raise the version when what is sent, or who
 * gets it, changes: everyone is asked again.
 */
const KEY_PREFIX = 'overlay-ai-data-consent:v1'

export type AiConsent = 'loading' | 'needed' | 'given'

const states = new Map<string, AiConsent>()
const listeners = new Set<() => void>()

function set(userId: string, state: AiConsent) {
  states.set(userId, state)
  listeners.forEach((listener) => listener())
}

export function subscribeAiConsent(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAiConsent(userId: string | undefined): AiConsent {
  return (userId && states.get(userId)) || 'loading'
}

/** Reads the saved answer once. If it can't be read, ask again rather than assume a yes. */
export async function loadAiConsent(userId: string): Promise<void> {
  if (states.has(userId)) return
  states.set(userId, 'loading')
  const saved = await AsyncStorage.getItem(`${KEY_PREFIX}:${userId}`).catch(() => null)
  if (states.get(userId) === 'loading') set(userId, saved ? 'given' : 'needed')
}

/** Lets the person in at once. If saving fails they are asked again on the next launch. */
export async function giveAiConsent(userId: string): Promise<void> {
  set(userId, 'given')
  await AsyncStorage.setItem(`${KEY_PREFIX}:${userId}`, new Date().toISOString()).catch(() => undefined)
}
