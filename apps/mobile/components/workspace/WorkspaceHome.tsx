import React, { useState } from 'react'
import { Alert, Pressable, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { WORKSPACE_ICON_PRESETS } from '../../../../src/shared/workspaces/icon-presets'
import { formatBytes } from '../../../../src/shared/storage/storage-limits'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { api } from '../../services/convexClient'
import { choosePicture } from '../../services/pictureService'
import { archiveWorkspace, renameWorkspace, setWorkspaceIcon, workspaceIconPath } from '../../services/workspaceManagementService'
import { useOpenPlans } from '../billing/AppStorePlans'
import { WorkspaceLogo } from '../identity/IdentityAvatar'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { SettingsPage, confirmRemoval } from '../ui/SettingsPage'
import { ShareBar } from './ShareBar'

/** Workspace: its icon and name, then who is in it, its rules, what it used and its plan. */
export function WorkspaceHome() {
  const { theme } = useTheme()
  const router = useRouter()
  const { activeWorkspace: workspace, activeWorkspaceId: id, refresh } = useWorkspace()
  const ready = useNativeDataReady()
  const people = useLiveResource(api.collaboration.management.view, ready && id ? { workspaceId: id, view: 'people' as const } : null).data
  const team = workspace?.kind === 'organization'
  const billing = useLiveResource(api.billing.browse.workspaceSummary, ready && team && id ? { workspaceId: id } : null).data
  const openPlans = useOpenPlans()
  const [choosingIcon, setChoosingIcon] = useState(false)
  const [saving, setSaving] = useState(false)

  const role = people?.currentRole ?? workspace?.role
  const manager = role === 'owner' || role === 'admin'
  const editable = Boolean(team && manager && id)
  const memberCount = people?.items.filter((item) => item.kind === 'member').length
  const plan = billing?.subscription
  const paid = plan?.planKind === 'paid' && plan.status !== 'canceled'
  const storage = billing?.storage
  const open = (section: string) => router.push({ pathname: '/workspace', params: { section } })
  const save = async (work: () => Promise<unknown>) => {
    if (saving) return
    setSaving(true)
    try {
      if (await work() === false) return
      hapticNotify()
      setChoosingIcon(false)
      await refresh().catch(() => undefined)
    } catch (reason) {
      Alert.alert('Not saved', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setSaving(false)
    }
  }
  const choosePlan = () => openPlans(id, workspace?.name)
  if (!workspace || !id) return <SettingsPage title="Workspace">{null}</SettingsPage>
  return (
    <SettingsPage title="">
      <View style={{ alignItems: 'center', gap: 12, paddingTop: 14 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Change the icon" disabled={!editable || saving} onPress={() => setChoosingIcon(true)}>
          <WorkspaceLogo workspace={workspace} size={84} />
        </Pressable>
        <WorkspaceName key={`${id}:${workspace.name}`} name={workspace.name} editable={editable && !saving} onSave={(name) => save(() => renameWorkspace(id, name))} />
      </View>
      {/* Every row is there from the first frame, so nothing moves under a finger while the values load. */}
      <Group>
        <GroupRow symbol="person.2" title="People" value={memberCount === undefined ? undefined : String(memberCount)} onPress={() => open('people')} />
        <GroupRow symbol="sparkles" title="Agents" onPress={() => open('agents')} />
        <GroupRow symbol="person.3" title="Teams" onPress={() => open('teams')} />
        <GroupRow symbol="tray" title="Shared with me" onPress={() => open('shared')} />
      </Group>
      <Group>
        <GroupRow symbol="shield" title="Rules" onPress={() => open('sharing')} />
        {team ? <GroupRow symbol="chart.bar" title="Usage" onPress={() => open('usage')} /> : null}
        <GroupRow symbol="creditcard" title="Plan" value={!team ? 'Yours' : billing === undefined ? undefined : paid ? (plan?.planTier === 'teams' ? 'Teams' : 'Personal') : 'None'} onPress={() => team ? open('billing') : router.push({ pathname: '/settings', params: { section: 'billing' } })} />
      </Group>
      {storage?.limitBytes ? (
        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          <ShareBar percent={(storage.usedBytes / storage.limitBytes) * 100} />
          <T style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{`${formatBytes(storage.usedBytes)} of ${formatBytes(storage.limitBytes)} used`}</T>
        </View>
      ) : null}
      {/* A new team's first steps, until it has a plan and other people. */}
      {team && manager && billing !== undefined && (!paid || (memberCount ?? 0) <= 1) ? (
        <Group label="Get started">
          {paid ? null : <GroupRow symbol="creditcard" title="Choose a plan" onPress={choosePlan} />}
          {(memberCount ?? 0) <= 1 ? <GroupRow symbol="person.badge.plus" title="Invite people" onPress={() => router.push({ pathname: '/settings', params: { section: 'invite' } })} /> : null}
        </Group>
      ) : null}
      {team && role === 'owner' ? (
        <Group inset={16}>
          <GroupRow title="Archive workspace" destructive onPress={() => confirmRemoval({
            title: `Archive ${workspace.name}?`,
            detail: 'Members lose access, and its plan or free trial ends now. Paid time isn’t refunded unless the law requires it. Its audit history is kept.',
            action: 'Archive',
            failed: 'Could not archive the workspace',
            run: async () => { await archiveWorkspace(id); await refresh(); router.back() },
          })} />
        </Group>
      ) : null}
      <ChoiceSheet visible={choosingIcon} title="Workspace icon" onClose={() => setChoosingIcon(false)}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 16, paddingVertical: 4, opacity: saving ? 0.5 : 1 }}>
          {WORKSPACE_ICON_PRESETS.map((preset, index) => {
            const chosen = !workspace.iconUrl && workspace.iconPreset === preset.id
            return (
              <Pressable key={preset.id} accessibilityRole="button" accessibilityLabel={`Icon ${index + 1}`} accessibilityState={{ selected: chosen }} disabled={saving} onPress={() => { hapticSelect(); void save(() => setWorkspaceIcon(id, preset.id)) }}
                style={{ padding: 4, borderRadius: 24, borderCurve: 'continuous', borderWidth: 2, borderColor: chosen ? theme.foreground : 'transparent' }}>
                <WorkspaceLogo workspace={{ name: workspace.name, iconPreset: preset.id }} size={68} />
              </Pressable>
            )
          })}
        </View>
        <Group>
          <GroupRow symbol="photo" title="Choose a photo" chevron={false} disabled={saving} onPress={() => void save(() => choosePicture(workspaceIconPath(id), id))} />
          <GroupRow symbol="character" title="Use its first letter" chevron={false} chosen={!workspace.iconUrl && !workspace.iconPreset} disabled={saving} onPress={() => void save(() => setWorkspaceIcon(id, null))} />
        </Group>
      </ChoiceSheet>
    </SettingsPage>
  )
}

/** The name in large type. Whoever may change it edits it right here. */
function WorkspaceName({ name, editable, onSave }: { name: string; editable: boolean; onSave: (name: string) => Promise<void> }) {
  const { theme } = useTheme()
  const [draft, setDraft] = useState(name)
  const finish = () => {
    const next = draft.trim()
    if (!next || next === name) setDraft(name)
    else void onSave(next).finally(() => setDraft(name))
  }
  return (
    <TextInput
      accessibilityLabel="Workspace name"
      editable={editable}
      value={draft}
      onChangeText={setDraft}
      onEndEditing={finish}
      maxLength={80}
      returnKeyType="done"
      autoCapitalize="words"
      style={{ alignSelf: 'stretch', textAlign: 'center', color: theme.foreground, fontFamily: 'GeistSemibold', fontSize: 25, letterSpacing: -0.4, paddingVertical: 4 }}
    />
  )
}
