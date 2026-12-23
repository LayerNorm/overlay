import React, { useState } from 'react'
import { Alert, ScrollView } from 'react-native'
import { useRouter } from 'expo-router'
import { WorkspaceLogo } from '../components/identity/IdentityAvatar'
import { Group, GroupRow } from '../components/ui/Grouped'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useCreateWorkspace } from '../hooks/useCreateWorkspace'
import { useTheme } from '../hooks/useTheme'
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
      <Group>
        <GroupRow symbol="person.2" title={`Manage ${workspace.activeWorkspace?.name ?? 'workspace'}`} detail="People, plan and how it looks" onPress={() => router.push('/workspace')} />
        <GroupRow symbol="plus" title={creating ? 'Creating workspace…' : 'New workspace'} chevron={false} disabled={creating} onPress={promptCreate} />
      </Group>
    </ScrollView>
  )
}
