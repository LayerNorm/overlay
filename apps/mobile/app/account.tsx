import React from 'react'
import { Alert, Linking, ScrollView, View } from 'react-native'
import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { useOpenPlans } from '../components/billing/AppStorePlans'
import { UserAvatar } from '../components/identity/IdentityAvatar'
import { OverlayMark } from '../components/shell/Brand'
import { T } from '../components/shell/primitives'
import { Group, GroupRow } from '../components/ui/Grouped'
import { useAppSession } from '../contexts/AppSessionContext'
import { useAuth } from '../contexts/AuthContext'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useAccountIdentity } from '../hooks/useAccountIdentity'
import { useAgentEyes } from '../hooks/useAgentEyes'
import { useYourComputers } from '../hooks/useComputers'
import { useLiveResource } from '../hooks/useLiveResource'
import { useTheme } from '../hooks/useTheme'
import { showShellExtensions } from '../lib/shellNavigation'
import { AUTH_BASE_URL } from '../services/appConfig'
import { api } from '../services/convexClient'
import { resetOnboarding } from '../services/onboardingService'

const LOOKS = { auto: 'Automatic', light: 'Light', dark: 'Dark' } as const

/** Settings, opened from your picture in every tab: you, your workspace, and everything that isn't a tab. */
export default function SettingsHome(): React.ReactElement {
  const router = useRouter()
  const { theme, appearanceMode } = useTheme()
  const { signOut, user } = useAuth()
  const workspace = useWorkspace()
  const { bootstrap, capabilities, isFeatureEnabled } = useAppSession()
  const identity = useAccountIdentity()
  const eyes = useAgentEyes(false)
  const ready = useNativeDataReady()
  const online = useYourComputers().computers?.filter((group) => group.computer.status === 'online').length ?? 0
  const openPlans = useOpenPlans()
  const workspaceId = workspace.activeWorkspaceId
  const billing = useLiveResource(
    api.billing.browse.workspaceSummary,
    ready && workspaceId && workspace.activeWorkspace?.kind === 'organization' ? { workspaceId } : null,
  )
  const subscription = billing.data?.subscription
  const paid = subscription?.planKind === 'paid' && subscription.status !== 'canceled'
  const plan = billing.data === undefined ? '' : paid ? (subscription?.planTier === 'teams' ? 'Teams' : 'Personal') : 'Free'
  const go = (path: string) => () => router.push(path as never)

  const confirmSignOut = () =>
    Alert.alert('Sign out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          void signOut()
            .then(() => {
              if (router.canDismiss()) router.dismissAll()
              router.replace('/auth-flow')
            })
            .catch(() => Alert.alert('Could not sign out', 'Check your connection and try again.'))
        },
      },
    ])
  const runSetupAgain = () => {
    if (!user?.id) return
    void resetOnboarding(user.id)
      .then(() => router.push('/onboarding'))
      .catch(() => Alert.alert('Could not start setup', 'Check your connection and try again.'))
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>
      <Group>
        <View style={{ paddingVertical: 4 }}>
          <GroupRow picture={<UserAvatar name={identity.name} photo={identity.photo} size={46} />} title={identity.name} detail={identity.email || undefined} onPress={go('/settings?section=account')} />
        </View>
      </Group>
      {workspace.workspacesEnabled ? (
        <Group>
          <GroupRow symbol="building.2" title="Workspace" value={workspace.activeWorkspace?.name} onPress={go('/spaces')} />
          {workspace.activeWorkspace?.kind === 'organization' ? (
            <GroupRow symbol="creditcard" title="Plan" value={plan} onPress={paid ? go('/settings?section=billing') : () => openPlans(workspaceId, workspace.activeWorkspace?.name)} />
          ) : null}
        </Group>
      ) : null}
      <Group>
        {capabilities.computers ? <GroupRow symbol="laptopcomputer" title="Computers" value={online ? `${online} online` : undefined} onPress={go('/computers')} /> : null}
        <GroupRow symbol="link" title="Connections" onPress={go('/connections')} />
        {showShellExtensions(bootstrap?.featureFlagRegistry, isFeatureEnabled('extensions')) ? <GroupRow symbol="square.grid.2x2" title="Apps" onPress={go('/tools')} /> : null}
        {isFeatureEnabled('automations') ? <GroupRow symbol="clock" title="Automations" onPress={go('/automations')} /> : null}
        <GroupRow symbol="brain" title="Memories" onPress={go('/settings?section=memories')} />
      </Group>
      <Group>
        <GroupRow symbol="bell" title="Notifications" onPress={go('/settings?section=notifications')} />
        <GroupRow symbol="circle.lefthalf.filled" title="Look and text size" value={LOOKS[appearanceMode]} onPress={go('/look')} />
        <GroupRow symbol="waveform" title="Voice" onPress={go('/voice')} />
      </Group>
      <Group>
        <GroupRow symbol="tray" title="Activity" onPress={go('/activity')} />
        <GroupRow symbol="archivebox" title="Archived" onPress={go('/archived')} />
        <GroupRow symbol="gearshape" title="More settings" onPress={go('/settings')} />
      </Group>
      <Group>
        <GroupRow symbol="questionmark.circle" title="Help" onPress={go('/settings?section=help')} />
        <GroupRow symbol="lock" title="Privacy" onPress={() => void Linking.openURL(`${AUTH_BASE_URL}/privacy`)} />
        <GroupRow symbol="sparkles" title="Run setup again" chevron={false} onPress={runSetupAgain} />
      </Group>
      <Group inset={16}><GroupRow title="Sign out" destructive onPress={confirmSignOut} /></Group>
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 8 }}>
        <OverlayMark size={44} color={theme.foreground} eyeX={eyes.x} eyeY={eyes.y} />
        <T style={{ color: theme.muted, fontSize: 14 }}>{`Overlay ${Constants.expoConfig?.version ?? ''}`.trim()}</T>
      </View>
    </ScrollView>
  )
}
