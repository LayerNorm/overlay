'use client'

import { useCallback } from 'react'
import { useAuth } from '@/contexts/AuthContext'

/** Loads the new session, then opens the page or the app the person was signing in to. */
export function useFinishSignIn(redirectUrl: string): () => Promise<void> {
  const { refreshSession } = useAuth()
  return useCallback(async () => {
    await refreshSession()
    if (redirectUrl.startsWith('overlay://')) window.location.href = redirectUrl
    else window.location.replace(redirectUrl)
  }, [redirectUrl, refreshSession])
}
