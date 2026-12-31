import React, { useState } from 'react'
import { ActivityIndicator, Alert, ScrollView, View } from 'react-native'
import type { McpServerSummary } from '@overlay/app-core'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { signInToMcpServer } from '../../lib/mcpSignIn'
import { disconnectMcpOAuth, testMcpServer } from '../../services/integrationsService'
import { archiveScopedItem } from '../../services/scopeService'
import { PillButton } from '../creatures/PillButton'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { confirmRemoval } from '../ui/SettingsPage'

export function needsSignIn(server: McpServerSummary): boolean {
  return server.authType === 'oauth' && server.oauthStatus !== 'connected'
}

function signInText(server: McpServerSummary): string {
  if (server.authType === 'oauth') return server.oauthStatus === 'connected' ? 'Signed in' : server.oauthStatus === 'needs_reauth' ? 'Sign in again' : 'Not signed in'
  return server.authType === 'bearer' ? 'A key' : server.authType === 'header' ? 'A header' : 'Not needed'
}

/** One server, inside a page sheet that names it: whether it works, its sign-in, and putting it away. */
export function McpDetailSheet({ server, onClose, onEdit }: { server: McpServerSummary & { canEdit?: boolean }; onClose: () => void; onEdit: () => void }): React.ReactElement {
  const { theme } = useTheme()
  const [busy, setBusy] = useState<'sign-in' | 'test' | 'archive' | null>(null)
  const canEdit = server.canEdit !== false
  const run = async (what: NonNullable<typeof busy>, failed: string, action: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await action()
    } catch (reason) {
      Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(null)
    }
  }
  const test = () => run('test', 'It did not connect', async () => {
    // With mcpServerId the server uses the sign-in it has saved.
    const result = await testMcpServer({ url: server.url, transport: server.transport, mcpServerId: server._id })
    if (result.requiresAuth) Alert.alert('It wants a sign-in', 'Choose OAuth under Edit, save, then sign in here.')
    else Alert.alert(result.ok ? 'It works' : 'It did not connect', result.ok ? `${result.toolCount ?? 0} tools found.` : result.error || 'Check the address and try again.')
  })
  const waiting = <ActivityIndicator size="small" color={theme.muted as string} />
  const problem = server.oauthError || server.toolCatalogError
  return (
    <ScrollView contentContainerStyle={{ paddingTop: 4, paddingBottom: 32, gap: 22 }}>
      {problem ? <Hint>{problem}</Hint> : null}
      {needsSignIn(server) && canEdit ? (
        <PillButton label="Sign in" busy={busy === 'sign-in'} disabled={Boolean(busy)} onPress={() => void run('sign-in', 'Could not sign in', () => signInToMcpServer(server._id))} />
      ) : null}
      <Group inset={16}>
        <GroupRow title="Address" detail={server.url} />
        <GroupRow title="Tools" value={server.toolCatalogCount ? String(server.toolCatalogCount) : 'None yet'} />
        <GroupRow title="Sign-in" value={signInText(server)} />
      </Group>
      {canEdit ? (
        <>
          <Group>
            <GroupRow symbol="bolt.horizontal" title="Check the connection" chevron={false} disabled={Boolean(busy)} picture={busy === 'test' ? waiting : undefined} onPress={() => void test()} />
            <GroupRow symbol="pencil" title="Edit" chevron={false} disabled={Boolean(busy)} onPress={onEdit} />
            <GroupRow symbol="archivebox" title="Archive" chevron={false} disabled={Boolean(busy)} picture={busy === 'archive' ? waiting : undefined} onPress={() => void run('archive', 'Not archived', async () => { await archiveScopedItem('mcp-servers', server._id); onClose() })} />
          </Group>
          {server.authType === 'oauth' && server.oauthStatus === 'connected' ? (
            <Group inset={16}>
              <GroupRow title="Sign out of it" destructive disabled={Boolean(busy)} onPress={() => confirmRemoval({
                title: `Sign out of ${server.name}?`, detail: 'Overlay can’t use its tools until you sign in again.', action: 'Sign out', failed: 'Still signed in',
                run: () => disconnectMcpOAuth(server._id),
              })} />
            </Group>
          ) : null}
        </>
      ) : <View><Hint>Only an admin or the person who added this can change it.</Hint></View>}
    </ScrollView>
  )
}
