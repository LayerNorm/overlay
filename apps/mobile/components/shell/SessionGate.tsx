import React, { useState } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'
import { usePathname } from 'expo-router'
import { useAuth } from '../../contexts/AuthContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useAiConsent } from '../../hooks/useAiConsent'
import { useTheme } from '../../hooks/useTheme'
import { confirmAccountDeletion } from '../../lib/confirmAccountDeletion'
import { setAiConsent } from '../../services/aiConsentService'
import { Button, T } from './primitives'
import { AiConsentScreen, WorkspaceGate } from './EntryScreens'

export function SessionGate({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, signOut, user } = useAuth()
  const { isInitialized, workspaceSetupRequired, error, refresh } = useAppSession()
  const { theme } = useTheme()
  const pathname = usePathname()
  const aiConsent = useAiConsent(isAuthenticated ? (user?.id ?? null) : null)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const leave = () => {
    setSignOutError(null)
    void signOut().catch(() => setSignOutError('Unable to sign out. Please try again.'))
  }
  const deleteAccount = () => {
    if (user) confirmAccountDeletion(user.id, signOut)
  }

  if (!isAuthenticated) return <>{children}</>
  if (isInitialized && aiConsent) return <>{children}</>
  if (isInitialized && aiConsent === false) {
    return (
      <AiConsentScreen
        theme={theme}
        error={signOutError}
        onAllow={() => {
          if (!user) return
          void setAiConsent(user.id, true).catch(() =>
            Alert.alert('Could not save your choice', 'Please try again.'),
          )
        }}
        onDecline={leave}
        onDeleteAccount={deleteAccount}
      />
    )
  }
  if (workspaceSetupRequired) {
    // Accepting an invitation is how someone without a workspace gets one here.
    if (pathname.startsWith('/invitations/')) return <>{children}</>
    return (
      <WorkspaceGate
        theme={theme}
        error={signOutError}
        onRetry={() => void refresh({ forceRefresh: true })}
        onSignOut={leave}
        onDeleteAccount={deleteAccount}
      />
    )
  }
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 20, backgroundColor: theme.background }}>
      {error ? <>
        <T style={{ color: theme.foreground }}>Unable to open your workspace.</T>
        <T accessibilityRole="alert" style={{ color: theme.muted }}>{error}</T>
        {signOutError ? <T style={{ color: theme.muted }}>{signOutError}</T> : null}
        <Button theme={theme} secondary onPress={() => void refresh({ forceRefresh: true })}>Try again</Button>
        <Button theme={theme} onPress={leave}>Use another account</Button>
      </> : <ActivityIndicator color={theme.foreground} />}
    </View>
  )
}
