import React, { useEffect, useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useTheme } from '../hooks/useTheme'
import { useAuth } from '../contexts/AuthContext'
import type { NativeAuthProvider } from '../services/authService'
import { signInWithNativeAuth } from '../services/nativeSignInService'
import { SignInScreen } from '../components/shell/EntryScreens'
import { errorText } from '../lib/errorText'

export default function AuthFlowScreen() {
  const { theme } = useTheme()
  const { completeNativeSignIn, isAuthenticated } = useAuth()
  const { force } = useLocalSearchParams<{ force?: string }>()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (isAuthenticated) router.replace('/')
  }, [isAuthenticated, router])
  const signIn = async (provider: NativeAuthProvider) => {
    setBusy(true)
    setError(null)
    try {
      const session = await signInWithNativeAuth({ forceSignIn: force === 'true', provider })
      if (!session) return
      await completeNativeSignIn(session)
      router.replace('/')
    } catch (next) {
      setError(errorText(next, 'Unable to sign in. Please try again.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SafeAreaView edges={['bottom']} style={{ flex: 1, backgroundColor: theme.background }}>
      <SignInScreen theme={theme} busy={busy} error={error} onSignIn={(provider) => void signIn(provider)} />
    </SafeAreaView>
  )
}
