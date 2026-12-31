import React, { useState } from 'react'
import { Alert } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { inviteToWorkspace, workspaceInviteLink } from '../../services/workspaceManagementService'
import { PillButton } from '../creatures/PillButton'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { SettingsPage } from '../ui/SettingsPage'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Workspace › People › Invite: email someone, or copy the link that lets them in. */
export function InvitePage() {
  const router = useRouter()
  const { activeWorkspaceId: id } = useWorkspace()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'member' | 'admin'>('member')
  const [busy, setBusy] = useState<'send' | 'copy' | null>(null)
  const [copied, setCopied] = useState('')
  const address = email.trim()
  const valid = EMAIL.test(address)
  const run = async (which: 'send' | 'copy') => {
    if (!id || !valid || busy) return
    setBusy(which)
    try {
      if (which === 'copy') {
        await Clipboard.setStringAsync(await workspaceInviteLink(id, address, role))
        setCopied(address)
      } else await inviteToWorkspace(id, address, role)
      hapticNotify()
      if (which === 'send') router.back()
    } catch (reason) {
      Alert.alert('Not invited', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(null)
    }
  }
  return (
    <SettingsPage title="Invite someone">
      <Field symbol="envelope" autoFocus placeholder="Email address" accessibilityLabel="Email address" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} returnKeyType="send" onSubmitEditing={() => void run('send')} />
      <Group inset={16}>
        <GroupRow title="Member" detail="Chats, runs agents and uses shared files" chosen={role === 'member'} chevron={false} onPress={() => setRole('member')} />
        <GroupRow title="Admin" detail="Also invites people and manages the workspace" chosen={role === 'admin'} chevron={false} onPress={() => setRole('admin')} />
      </Group>
      <PillButton label="Send invitation" busy={busy === 'send'} disabled={!valid || busy !== null} onPress={() => void run('send')} />
      <Group hint="The link works only for this email address.">
        <GroupRow symbol={copied && copied === address ? 'checkmark' : 'link'} title={busy === 'copy' ? 'Copying…' : copied && copied === address ? 'Link copied' : 'Copy invite link'} chevron={false} disabled={!valid || busy !== null} onPress={() => void run('copy')} />
      </Group>
    </SettingsPage>
  )
}
