'use client'

import { useEffect } from 'react'
import { useAuth } from '@/contexts/AuthContext'

/** Pages an AI app sends a person to: signed out, they sign in (or create an account) and come straight back. */
export function useSignInRedirect() {
  const { isAuthenticated, isLoading } = useAuth()
  useEffect(() => {
    if (isLoading || isAuthenticated) return
    const back = `${window.location.pathname}${window.location.search}`
    window.location.replace(`/auth/sign-in?redirect=${encodeURIComponent(back)}`)
  }, [isAuthenticated, isLoading])
  return { ready: isAuthenticated && !isLoading }
}
