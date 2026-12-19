import React, { useState } from 'react'
import { Alert } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { Button, Form, HStack, Host, Image, RNHostView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui'
import { foregroundStyle, lineLimit, listSectionSpacing, tint } from '@expo/ui/swift-ui/modifiers'
import { useAccountIdentity } from '../hooks/useAccountIdentity'
import { UserAvatar, WorkspaceLogo } from '../components/identity/IdentityAvatar'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useAppSession } from '../contexts/AppSessionContext'
import { useTheme } from '../hooks/useTheme'
import { showShellExtensions } from '../lib/shellNavigation'
import { useCreateWorkspace } from '../hooks/useCreateWorkspace'

/**
 * Account sheet (opened from the person button in every tab's header):
 * workspace switcher plus the destinations that don't get a tab.
 */
export default function AccountSheet(): React.ReactElement {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  const { signOut } = useAuth()
  const workspace = useWorkspace()
  const { bootstrap, isFeatureEnabled } = useAppSession()
  const [pendingId, setPendingId] = useState<string | null>(null)

  const identity = useAccountIdentity()
  const go = (path: string) => {
    router.dismiss()
    router.push(path as never)
  }
  const confirmSignOut = () =>
    Alert.alert('Sign out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: () => {
          void signOut()
            .then(() => {
              if (router.canDismiss()) router.dismiss()
              router.replace('/auth-flow')
            })
            .catch(() => Alert.alert('Unable to sign out', 'Please try again.'))
        },
      },
    ])

  const { creating, promptCreate } = useCreateWorkspace(() => { if (router.canDismiss()) router.dismiss() })

  const selectedWorkspace = pendingId ?? workspace.activeWorkspaceId ?? ''
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.dismiss()} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(theme.foreground as string), listSectionSpacing('compact')]}>
          <Section>
            <Button onPress={() => go('/settings?section=account')}>
              <HStack spacing={12}>
                <RNHostView matchContents>
                  <UserAvatar name={identity.name} photo={identity.photo} size={40} />
                </RNHostView>
                <VStack alignment="leading" spacing={2}>
                  <Text modifiers={[lineLimit(1), foregroundStyle(theme.foreground as string)]}>{identity.name}</Text>
                  {identity.email ? (
                    <Text modifiers={[lineLimit(1), foregroundStyle(theme.muted as string)]}>{identity.email}</Text>
                  ) : null}
                </VStack>
                <Spacer />
              </HStack>
            </Button>
          </Section>
          {workspace.workspacesEnabled && workspace.workspaces.length ? (
            <Section title="Workspace">
              {workspace.workspaces.map((item) => (
                <Button
                  key={item.id}
                  onPress={() => {
                    if (item.id === workspace.activeWorkspaceId || workspace.isSwitching) return
                    setPendingId(item.id)
                    void workspace
                      .switchWorkspace(item.id)
                      .then(() => { if (router.canDismiss()) router.dismiss() })
                      .catch(() => Alert.alert('Could not switch workspace', 'Check your connection and try again.'))
                      .finally(() => setPendingId(null))
                  }}
                >
                  <HStack spacing={12}>
                    <RNHostView matchContents>
                      <WorkspaceLogo workspace={item} size={28} />
                    </RNHostView>
                    <Text modifiers={[lineLimit(1), foregroundStyle(theme.foreground as string)]}>{item.name}</Text>
                    <Spacer />
                    {item.id === selectedWorkspace ? (
                      <Image systemName="checkmark" size={14} color={theme.foreground as string} />
                    ) : null}
                  </HStack>
                </Button>
              ))}
              <Button onPress={promptCreate} systemImage="plus" label={creating ? 'Creating workspace…' : 'Create workspace'} />
              <Button onPress={() => go('/workspace')} systemImage="building.2" label="Manage workspace" />
            </Section>
          ) : null}
          <Section>
            {isFeatureEnabled('automations') ? (
              <Button onPress={() => go('/automations')} systemImage="bolt.badge.clock" label="Automations" />
            ) : null}
            {showShellExtensions(bootstrap?.featureFlagRegistry, isFeatureEnabled('extensions')) ? (
              <Button onPress={() => go('/tools')} systemImage="puzzlepiece.extension" label="Extensions" />
            ) : null}
            <Button onPress={() => go('/activity')} systemImage="bell" label="Activity" />
            <Button onPress={() => go('/voice')} systemImage="waveform" label="Voice" />
          </Section>
          <Section>
            <Button onPress={() => go('/settings')} systemImage="gearshape" label="Settings" />
            <Button onPress={() => go('/onboarding')} systemImage="sparkles" label="See the intro" />
          </Section>
          <Section>
            <Button role="destructive" onPress={confirmSignOut} label="Sign Out" />
          </Section>
        </Form>
      </Host>
    </>
  )
}
