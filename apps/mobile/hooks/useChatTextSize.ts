import { useSyncExternalStore } from 'react'
import { CHAT_TEXT_SIZE, loadMobilePreferences, subscribeMobilePreferences } from '../services/mobilePreferencesService'

let size: number = CHAT_TEXT_SIZE.default
let loading = false
const listeners = new Set<() => void>()

function set(next: number) {
  if (next === size) return
  size = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!loading) {
    loading = true
    subscribeMobilePreferences((preferences) => set(preferences.chatTextSize))
    void loadMobilePreferences().then((preferences) => set(preferences.chatTextSize)).catch(() => undefined)
  }
  return () => {
    listeners.delete(listener)
  }
}

/** The message text size chosen in Settings, shared by every bubble without a storage read each. */
export function useChatTextSize(): number {
  return useSyncExternalStore(subscribe, () => size)
}
