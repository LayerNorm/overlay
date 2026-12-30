import React from 'react'
import { Alert, Linking, Pressable, ScrollView, View } from 'react-native'
import Constants from 'expo-constants'
import { Stack, useRouter } from 'expo-router'
import { useOpenPlans } from '../components/billing/AppStorePlans'
import { UserAvatar } from '../components/identity/IdentityAvatar'
import { NativeSegmented } from '../components/navigation/NativeSegmented'
import { OverlayMark } from '../components/shell/Brand'
import { T } from '../components/shell/primitives'
import { Group, GroupRow } from '../components/ui/Grouped'
import { useAppSession } from '../contexts/AppSessionContext'
import { useAuth } from '../contexts/AuthContext'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useAccountIdentity } from '../hooks/useAccountIdentity'
import { useYourComputers } from '../hooks/useComputers'
import { useLiveResource } from '../hooks/useLiveResource'
import { useMobilePreferences } from '../hooks/useMobilePreferences'
import { useTheme } from '../hooks/useTheme'
import { showShellExtensions } from '../lib/shellNavigation'
import { AUTH_BASE_URL } from '../services/appConfig'
import { api } from '../services/convexClient'
import { resetOnboarding } from '../services/onboardingService'

const LOOKS = [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'auto', label: 'Automatic' }] as const

/** Opened from your picture in every tab: you, your workspace, how the app looks and feels, and everything that isn't a tab. */
export default function SettingsHome(): React.ReactElement {
  const router = useRouter()
  const { theme, appearanceMode, setAppearanceMode } = useTheme()
  const { preferences, updatePreferences } = useMobilePreferences()
  const { signOut, user } = useAuth()
  const workspace = useWorkspace()
  const { bootstrap, capabilities, isFeatureEnabled } = useAppSession()
  const identity = useAccountIdentity()
  const ready = useNativeDataReady()
  const online = useYourComputers().computers?.filter((group) => group.computer.status === 'online').length ?? 0
  const openPlans = useOpenPlans()
  const workspaceId = workspace.activeWorkspaceId
  const billing = useLiveResource(
    api.billing.browse.workspaceSummary,
    ready && workspaceId && workspace.activeWorkspace?.kind === 'organization' ? { workspaceId } : null,
  )
  const activity = useLiveResource(api.collaboration.activity.notifications, ready && workspaceId ? { workspaceId } : null)
  const unread = activity.data?.filter((item) => !item.readAt).length ?? 0
  const subscription = billing.data?.subscription
  const paid = subscription?.planKind === 'paid' && subscription.status !== 'canceled'
  const plan = billing.data === undefined ? '' : paid ? (subscription?.planTier === 'teams' ? 'Teams' : 'Personal') : 'Free'
  const go = (path: string) => () => router.push(path as never)

  const notSaved = () => Alert.alert('Not saved', 'Try again in a moment.')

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
      {/* The picture and name are the title. */}
      <Stack.Screen options={{ title: '' }} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[identity.name, identity.email].filter(Boolean).join(', ')}
        accessibilityHint="Opens your account"
        onPress={go('/settings?section=account')}
        style={({ pressed }) => ({ alignItems: 'center', paddingHorizontal: 16, opacity: pressed ? 0.6 : 1 })}
      >
        <UserAvatar name={identity.name} photo={identity.photo} size={76} />
        <T numberOfLines={2} style={{ color: theme.foreground, fontSize: 21, lineHeight: 27, letterSpacing: -0.4, fontFamily: 'GeistSemibold', textAlign: 'center', paddingTop: 10 }}>{identity.name}</T>
        {identity.email && identity.email !== identity.name ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: 16, lineHeight: 22 }}>{identity.email}</T> : null}
      </Pressable>
      <Group>
        <GroupRow symbol="bell" title="Activity" value={unread ? `${unread} new` : undefined} onPress={go('/activity')} />
        {capabilities.computers ? <GroupRow symbol="laptopcomputer" title="Computers" value={online ? `${online} online` : undefined} onPress={go('/computers')} /> : null}
        <GroupRow symbol="link" title="Connections" onPress={go('/connections')} />
        {isFeatureEnabled('automations') ? <GroupRow symbol="clock" title="Automations" onPress={go('/automations')} /> : null}
        {showShellExtensions(bootstrap?.featureFlagRegistry, isFeatureEnabled('extensions')) ? <GroupRow symbol="square.grid.2x2" title="Apps" onPress={go('/tools')} /> : null}
        <GroupRow symbol="brain" title="Memories" onPress={go('/settings?section=memories')} />
      </Group>
      {workspace.workspacesEnabled ? (
        <Group>
          <GroupRow symbol="building.2" title="Workspace" value={workspace.activeWorkspace?.name} onPress={go('/spaces')} />
          {workspace.activeWorkspace?.kind === 'organization' ? (
            <GroupRow symbol="creditcard" title="Plan" value={plan} onPress={paid ? go('/settings?section=billing') : () => openPlans(workspaceId, workspace.activeWorkspace?.name)} />
          ) : null}
        </Group>
      ) : null}
      <View>
        <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 16, paddingBottom: 8 }}>Appearance</T>
        <NativeSegmented value={appearanceMode} options={LOOKS} onChange={(mode) => void setAppearanceMode(mode).catch(notSaved)} />
      </View>
      <Group label="Settings">
        <GroupRow symbol="textformat.size" title="Text size" onPress={go('/look')} />
        <GroupRow symbol="hand.tap" title="Haptics" on={preferences.hapticsEnabled} onToggle={(hapticsEnabled) => void updatePreferences({ hapticsEnabled }).catch(notSaved)} />
        <GroupRow symbol="bell.badge" title="Notifications" onPress={go('/settings?section=notifications')} />
        <GroupRow symbol="waveform" title="Voice" onPress={go('/voice')} />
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
        <OverlayMark size={44} color={theme.foreground} />
        <T style={{ color: theme.muted, fontSize: 14 }}>{`Overlay ${Constants.expoConfig?.version ?? ''}`.trim()}</T>
      </View>
    </ScrollView>
  )
}
