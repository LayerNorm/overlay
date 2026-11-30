import AsyncStorage from '@react-native-async-storage/async-storage'

/** Raise the version to ask everyone again, for example when the providers or the data sent to them change. */
const CONSENT_VERSION = 1
const key = (userId: string) => `overlay-ai-data-consent-v${CONSENT_VERSION}:${userId}`
const listeners = new Set<() => void>()

/** Permission to send this person's content to AI providers, kept on this device for each account. */
export async function hasAiConsent(userId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(key(userId))) === 'granted'
}

export async function setAiConsent(userId: string, granted: boolean): Promise<void> {
  if (granted) await AsyncStorage.setItem(key(userId), 'granted')
  else await AsyncStorage.removeItem(key(userId))
  listeners.forEach((listener) => listener())
}

export function subscribeAiConsent(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
