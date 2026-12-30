import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useAuth } from '../../contexts/AuthContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { getAccountDeletionState, subscribeAccountDeletion } from '../../services/accountDeletionService'
import { appJson } from '../../services/appApi'
import { api } from '../../services/convexClient'
import { choosePicture } from '../../services/pictureService'
import { saveAccountName } from '../../services/settingsNativeService'
import { PillButton } from '../creatures/PillButton'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { SettingsPage } from '../ui/SettingsPage'

type WorkspaceProfile = { displayName: string; photoUrl: string | null; displayNameOverride: string | null; hasCustomPhoto: boolean }

const ACCOUNT = '/api/v1/account/profile'

/** Settings › You: the person's photo and name everywhere, and the ones used only in this workspace. */
export function ProfilePage() {
  const { theme } = useTheme()
  const router = useRouter()
  const { user } = useAuth()
  const ready = useNativeDataReady()
  const { activeWorkspace, activeWorkspaceId, refresh } = useWorkspace()
  const account = useLiveResource(api.auth.accountBrowse.identity, ready ? {} : null, user?.id).data
  const deletion = useSyncExternalStore(subscribeAccountDeletion, getAccountDeletionState, getAccountDeletionState)
  const team = activeWorkspace?.kind === 'organization' && activeWorkspaceId ? activeWorkspaceId : null
  const profilePath = `/api/v1/workspaces/${encodeURIComponent(team ?? '')}/profile`
  const [here, setHere] = useState<WorkspaceProfile | null>(null)
  const [busy, setBusy] = useState(false)
  const [naming, setNaming] = useState<'account' | 'workspace' | null>(null)
  const [name, setName] = useState('')
  const [saves, setSaves] = useState(0)
  useEffect(() => {
    if (!team) return
    let shown = true
    void appJson<WorkspaceProfile>(profilePath, { workspaceId: team }).then((profile) => { if (shown) setHere(profile) }).catch(() => undefined)
    return () => { shown = false }
  }, [profilePath, team, saves])

  // The account record can lack the sign-in provider's name and email.
  const displayName = account?.displayNameOverride || (account?.email ? account.displayName : '') || [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Your account'
  const off = busy || deletion.busy
  const run = (work: () => Promise<unknown>, done?: () => void) => {
    if (off) return
    setBusy(true)
    work()
      .then(async (changed) => {
        if (changed === false) return
        hapticNotify()
        done?.()
        setSaves((count) => count + 1)
        await refresh().catch(() => undefined)
      })
      .catch((reason: unknown) => Alert.alert('Not saved', errorText(reason, 'Check your connection and try again.')))
      .finally(() => setBusy(false))
  }
  const patchHere = (json: Record<string, unknown>) => appJson(profilePath, { method: 'PATCH', workspaceId: team ?? undefined, json })
  const rename = (which: 'account' | 'workspace') => {
    setName(which === 'account' ? displayName : here?.displayNameOverride ?? '')
    setNaming(which)
  }
  return (
    <SettingsPage title="You">
      <View style={{ alignItems: 'center', paddingTop: 14 }}>
        <MemberAvatar name={displayName} photoUrl={account?.photoUrl} size={104} />
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 23, lineHeight: 29, fontFamily: 'GeistSemibold', textAlign: 'center', paddingTop: 12 }}>{displayName}</T>
        <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>{account?.email || user?.email || ''}</T>
        {busy ? <ActivityIndicator style={{ paddingTop: 8 }} color={theme.muted as string} /> : null}
      </View>
      <Group>
        <GroupRow symbol="pencil" title="Change your name" chevron={false} disabled={off} onPress={() => rename('account')} />
        <GroupRow symbol="camera" title="Choose a photo" chevron={false} disabled={off} onPress={() => run(() => choosePicture(`${ACCOUNT}/photo`))} />
        {account?.hasCustomPhoto ? <GroupRow symbol="arrow.counterclockwise" title="Use my original photo" chevron={false} disabled={off} onPress={() => run(() => appJson(ACCOUNT, { method: 'PATCH', json: { resetPhoto: true } }))} /> : null}
      </Group>
      {team && here ? (
        <Group label={`Only in ${activeWorkspace?.name}`} inset={16}>
          <GroupRow title="Name here" value={here.displayNameOverride ?? 'Same'} disabled={off} onPress={() => rename('workspace')} />
          <GroupRow title="Use a different photo here" on={here.hasCustomPhoto} disabled={off} onToggle={(on) => run(() => on ? choosePicture(`${profilePath}/photo`, team) : patchHere({ resetPhoto: true }))} />
          {here.hasCustomPhoto ? <GroupRow picture={<MemberAvatar name={here.displayName} photoUrl={here.photoUrl} size={30} />} title="Change this photo" chevron={false} disabled={off} onPress={() => run(() => choosePicture(`${profilePath}/photo`, team))} /> : null}
        </Group>
      ) : null}
      <Group inset={16} hint={deletion.error ?? undefined}>
        <GroupRow title={deletion.busy ? 'Deleting…' : 'Delete account'} destructive disabled={off} onPress={() => router.push({ pathname: '/settings', params: { section: 'delete-account' } })} />
      </Group>
      <ChoiceSheet visible={naming !== null} title={naming === 'workspace' ? `Your name in ${activeWorkspace?.name ?? 'this workspace'}` : 'Your name'} hint={naming === 'workspace' ? 'Leave it empty to use your usual name.' : undefined} onClose={() => setNaming(null)}>
        <Field autoFocus placeholder={displayName} accessibilityLabel="Name" maxLength={80} autoCapitalize="words" value={name} onChangeText={setName} />
        <PillButton label="Save" busy={busy} disabled={naming === 'account' && !name.trim()} onPress={() => run(
          () => naming === 'workspace' ? patchHere({ displayName: name.trim() || null }) : saveAccountName(name),
          () => setNaming(null),
        )} />
      </ChoiceSheet>
    </SettingsPage>
  )
}
