import { useEffect, useState } from 'react'
import { hasAiConsent, subscribeAiConsent } from '../services/aiConsentService'

/** Whether this account has allowed AI data sharing here; null while loading. Unreadable storage asks again. */
export function useAiConsent(userId: string | null): boolean | null {
  const [state, setState] = useState<{ userId: string; granted: boolean } | null>(null)
  useEffect(() => {
    if (!userId) return
    let current = true
    const load = () =>
      void hasAiConsent(userId)
        .catch(() => false)
        .then((granted) => {
          if (current) setState({ userId, granted })
        })
    load()
    const stop = subscribeAiConsent(load)
    return () => {
      current = false
      stop()
    }
  }, [userId])
  return state && state.userId === userId ? state.granted : null
}
