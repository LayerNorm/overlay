import React, { useState } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { useRouter } from 'expo-router'
import { WorkspaceLogo } from '../components/identity/IdentityAvatar'
import { PillButton } from '../components/creatures/PillButton'
import { Group, GroupRow } from '../components/ui/Grouped'
import { confirmRemoval } from '../components/ui/SettingsPage'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useCreateWorkspace } from '../hooks/useCreateWorkspace'
import { useTheme } from '../hooks/useTheme'
import { errorText } from '../lib/errorText'
import { acceptWorkspaceInvitation, declineWorkspaceInvitation } from '../services/workspaceManagementService'
import { needsOnboarding } from '../services/onboardingService'

/** Your workspaces: tap one to switch to it, or make a new one. */
export default function WorkspacesPage(): React.ReactElement {
  const router = useRouter()
  const { theme } = useTheme()
  const { user } = useAuth()
  const workspace = useWorkspace()
  const [pendingId, setPendingId] = useState<string | null>(null)
  // A new workspace opens setup when the person hasn't done it yet, as it does on the web.
  const { creating, promptCreate } = useCreateWorkspace((workspaceId) => {
    if (router.canDismiss()) router.dismissAll()
    if (!user?.id) return
    // Someone who has done setup still gets the new workspace's own first steps: plan, people, first task.
    void needsOnboarding(user.id, workspaceId).then((needed) => router.push(needed ? '/onboarding' : '/workspace'))
  })
  const [joining, setJoining] = useState<string | null>(null)
  const join = async (invitationId: string) => {
    if (joining) return
    setJoining(invitationId)
    try {
      const { activeWorkspaceId: joined } = await acceptWorkspaceInvitation(invitationId)
      await workspace.refresh()
      if (joined) await workspace.switchWorkspace(joined).catch(() => undefined)
      if (router.canDismiss()) router.dismissAll()
    } catch (reason) {
      Alert.alert('Could not join', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setJoining(null)
    }
  }
  const selected = pendingId ?? workspace.activeWorkspaceId
  const switchTo = (id: string) => {
    if (id === workspace.activeWorkspaceId || workspace.isSwitching) return
    setPendingId(id)
    // Back to the tabs straight away: the app stays usable while the new workspace loads.
    if (router.canDismiss()) router.dismissAll()
    void workspace.switchWorkspace(id)
      .catch(() => Alert.alert('Could not switch workspace', 'Check your connection and try again.'))
      .finally(() => setPendingId(null))
  }
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>
      <Group inset={64}>
        {workspace.workspaces.map((item) => (
          <GroupRow key={item.id} picture={<WorkspaceLogo workspace={item} size={34} />} title={item.name} chosen={item.id === selected} chevron={false} onPress={() => switchTo(item.id)} />
        ))}
      </Group>
      {workspace.invitations.length ? (
        <Group label="Invitations" inset={16}>
          {workspace.invitations.map((invitation) => (
            <View key={invitation.id} style={{ paddingBottom: 14 }}>
              <GroupRow picture={<WorkspaceLogo workspace={{ name: invitation.workspaceName }} size={34} />} title={invitation.workspaceName} detail={invitation.role === 'admin' ? 'Asks you to join as an admin' : 'Asks you to join'} />
              <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16 }}>
                <View style={{ flex: 1 }}><PillButton label="Decline" variant="secondary" disabled={joining !== null} onPress={() => confirmRemoval({ title: `Decline ${invitation.workspaceName}?`, detail: 'Someone there would have to invite you again.', action: 'Decline', failed: 'Not declined', run: () => declineWorkspaceInvitation(invitation.id) })} /></View>
                <View style={{ flex: 1 }}><PillButton label="Join" busy={joining === invitation.id} disabled={joining !== null} onPress={() => void join(invitation.id)} /></View>
              </View>
            </View>
          ))}
        </Group>
      ) : null}
      <Group>
        <GroupRow symbol="person.2" title={`Manage ${workspace.activeWorkspace?.name ?? 'workspace'}`} detail="People, plan and how it looks" onPress={() => router.push('/workspace')} />
        <GroupRow symbol="plus" title={creating ? 'Creating workspace…' : 'New workspace'} chevron={false} disabled={creating} onPress={promptCreate} />
      </Group>
    </ScrollView>
  )
}
