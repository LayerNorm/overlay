import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { useRouter } from 'expo-router'
import { onboardingThread, type OnboardingSession } from '@overlay/app-core/onboarding'
import { OnboardingFlow } from '../components/onboarding/OnboardingFlow'
import { OnboardingIntro } from '../components/onboarding/OnboardingIntro'
import { OnboardingSetup } from '../components/onboarding/OnboardingSetup'
import { Button, T } from '../components/shell/primitives'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useTheme } from '../hooks/useTheme'
import { markOnboardingSeenLocally, requestOnboarding, skipOnboarding } from '../services/onboardingService'
import { errorText } from '../lib/errorText'

type State =
  | { kind: 'loading' }
  | { kind: 'setup'; session: OnboardingSession }
  | { kind: 'tour' }
  | { kind: 'error'; message: string }

/**
 * Setup, when the server says this person hasn't done it: the same guided questions and first task as the web.
 * Once setup is done (finished or skipped on any surface) this screen replays the short intro instead. Account →
 * Run setup again resets setup on the server first, so it opens setup.
 */
export default function OnboardingScreen(): React.ReactElement {
  const router = useRouter()
  const { theme } = useTheme()
  const { user } = useAuth()
  const { activeWorkspaceId, activeWorkspace } = useWorkspace()
  const [loaded, setState] = useState<State>({ kind: 'loading' })
  // With no workspace there is nothing to set up, so the short tour shows straight away.
  const state: State = activeWorkspaceId ? loaded : { kind: 'tour' }
  const [intro, setIntro] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const userId = user?.id

  useEffect(() => {
    if (!activeWorkspaceId) return
    let active = true
    void (async () => {
      const current = await requestOnboarding(activeWorkspaceId)
      if (current.completed) {
        if (userId) await markOnboardingSeenLocally(userId)
        if (active) setState({ kind: 'tour' })
        return
      }
      const started = await requestOnboarding(activeWorkspaceId, { action: 'start' })
      if (!active) return
      if (started.completed || !started.session) {
        setState({ kind: 'tour' })
        return
      }
      // A first visit opens with the short welcome, as on the web.
      setIntro(!current.session)
      setState({ kind: 'setup', session: started.session })
    })().catch((reason: unknown) => {
      if (active) setState({ kind: 'error', message: errorText(reason, 'Setup couldn’t be loaded.') })
    })
    return () => {
      active = false
      setState({ kind: 'loading' })
    }
  }, [activeWorkspaceId, attempt, userId])

  const openWorkspace = useCallback(() => {
    if (router.canGoBack()) router.back()
    else router.replace('/(tabs)/agents')
  }, [router])

  // Finishing opens the first task's thread (or Overlay's, where setup ran), as on the web.
  const finished = useCallback((session: OnboardingSession) => {
    if (userId) void markOnboardingSeenLocally(userId)
    router.replace('/(tabs)/agents')
    router.push(`/dm/${onboardingThread(session).conversationId}` as never)
  }, [router, userId])

  // Skipping records setup as done; if saving fails the workspace still opens and setup resumes next time.
  const skip = useCallback(() => {
    if (userId && activeWorkspaceId) void skipOnboarding(userId, activeWorkspaceId).catch(() => undefined)
    router.replace('/(tabs)/agents')
  }, [activeWorkspaceId, router, userId])
  const dismissIntro = useCallback(() => setIntro(false), [])

  if (state.kind === 'tour') return <OnboardingFlow onFinish={openWorkspace} />
  if (state.kind === 'setup') {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <OnboardingSetup
          initial={state.session}
          workspaceName={activeWorkspace?.name ?? state.session.workspaceContext?.workspaceName ?? 'Your workspace'}
          firstName={user?.firstName}
          onFinished={finished}
          onSkip={skip}
        />
        {intro ? <OnboardingIntro onDone={dismissIntro} /> : null}
      </View>
    )
  }
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 16, backgroundColor: theme.background }}>
      {state.kind === 'loading' ? <ActivityIndicator color={theme.muted as string} /> : (
        <>
          <T accessibilityRole="alert" style={{ color: theme.muted, fontSize: 15, textAlign: 'center' }}>{state.message}</T>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button theme={theme} secondary onPress={() => setAttempt((value) => value + 1)}>Try again</Button>
            <Button theme={theme} onPress={openWorkspace}>Open workspace</Button>
          </View>
        </>
      )}
    </View>
  )
}
