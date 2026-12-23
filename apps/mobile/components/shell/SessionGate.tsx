import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { useAuth } from '../../contexts/AuthContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useTheme } from '../../hooks/useTheme'
import { PillButton } from '../creatures/PillButton'
import { T } from './primitives'
import { WorkspaceGate } from './EntryScreens'
import { AiConsentScreen } from './AiConsentScreen'
import { useCreateWorkspace } from '../../hooks/useCreateWorkspace'
import { getAiConsent, giveAiConsent, loadAiConsent, subscribeAiConsent } from '../../services/aiConsentService'

const RETRY_MS = 10_000

export function SessionGate({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, signOut, user } = useAuth()
  const { isInitialized, isRefreshing, workspaceSetupRequired, error, refresh } = useAppSession()
  const { theme } = useTheme()
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const { creating, promptCreate } = useCreateWorkspace()
  const userId = user?.id
  const consent = useSyncExternalStore(subscribeAiConsent, () => getAiConsent(userId))
  useEffect(() => {
    if (userId) void loadAiConsent(userId)
  }, [userId])
  // Stays up while it tries again, so the page does not flash between an error and a spinner.
  const [failed, setFailed] = useState(false)
  if (error && !failed) setFailed(true)
  if (isInitialized && failed) setFailed(false)
  useEffect(() => {
    if (!isAuthenticated || isInitialized || !error) return
    const timer = setTimeout(() => void refresh({ forceRefresh: true }), RETRY_MS)
    return () => clearTimeout(timer)
  }, [error, isAuthenticated, isInitialized, refresh])
  if (!isAuthenticated) return <>{children}</>
  if (isInitialized) {
    if (consent === 'given') return <>{children}</>
    if (consent === 'loading' || !userId) return <View style={{ flex: 1, backgroundColor: theme.background }} />
    return <AiConsentScreen error={signOutError} onAgree={() => void giveAiConsent(userId)} onSignOut={() => {
      void signOut().catch(() => setSignOutError('Unable to sign out. Please try again.'))
    }} />
  }
  if (workspaceSetupRequired) return <WorkspaceGate theme={theme} creating={creating} onCreate={promptCreate} onSignOut={() => {
    void signOut().catch(() => setSignOutError('Unable to sign out. Please try again.'))
  }} />
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 28, backgroundColor: theme.background }}>
      {failed ? <>
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 22, lineHeight: 28, fontFamily: 'GeistSemibold', textAlign: 'center' }}>Overlay did not open</T>
        <T accessibilityRole="alert" style={{ color: theme.muted, fontSize: 16, lineHeight: 23, textAlign: 'center', paddingTop: 8, paddingBottom: 28 }}>
          {signOutError ?? 'Check your internet connection. Overlay keeps trying, and opens as soon as it can.'}
        </T>
        <View style={{ gap: 10 }}>
          <PillButton label="Try now" busy={isRefreshing} onPress={() => void refresh({ forceRefresh: true })} />
          <PillButton label="Use another account" variant="plain" onPress={() => { void signOut().catch(() => setSignOutError('Unable to sign out. Please try again.')) }} />
        </View>
      </> : <ActivityIndicator color={theme.foreground} />}
    </View>
  )
}
