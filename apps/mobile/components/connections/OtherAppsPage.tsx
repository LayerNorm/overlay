import React, { useState } from 'react'
import { Alert, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { MCP_ACCESS_DESCRIPTION, MCP_ACCESS_LABEL, MCP_ACCESS_LEVELS, canGrantMcpAccess, type McpAccessLevel } from '../../../../src/shared/mcp/access'
import { MCP_GUIDE_APPS, mcpGuide, type McpGuideApp } from '../../../../src/shared/mcp/connect-guide'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticSelect } from '../../lib/haptics'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { api } from '../../services/convexClient'
import { mobileOverlayAppClient } from '../../services/overlayClient'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { PageLoading, SettingsPage, confirmRemoval } from '../ui/SettingsPage'
import { useConnectionScope } from './ConnectionsPage'

const ENDPOINT = `${AUTH_BASE_URL}/api/mcp`
const when = (time: number | null) => time ? new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null

/** Settings › Connections › Use Overlay in other apps: what is connected, and how to add one (internal/develop/mcp-access.md). */
export function OtherAppsPage() {
  const workspaceId = useConnectionScope()
  const { workspaces } = useWorkspace()
  const connections = useLiveResource(api.integrations.mcpBrowse.connections, workspaceId ? {} : null)
  const [app, setApp] = useState<McpGuideApp | null>(null)
  const [token, setToken] = useState(false)
  if (connections.error) return <SettingsPage fill><CreatureEmpty title="Could not load your apps" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={connections.retry} /></SettingsPage>
  if (connections.loading || !workspaceId) return <SettingsPage><PageLoading /></SettingsPage>
  const workspaceName = (id: string) => workspaces.find((workspace) => workspace.id === id)?.name ?? 'another workspace'
  return (
    <SettingsPage>
      {connections.data?.length ? (
        <Group label="Connected" hint="Tap one to disconnect it.">
          {connections.data.map((item) => {
            const used = when(item.lastUsedAt)
            return (
              <GroupRow key={item.id} symbol={item.kind === 'token' ? 'key' : 'square.on.square'} title={item.name} detail={`${MCP_ACCESS_LABEL[item.access]} in ${workspaceName(item.workspaceId)} · ${used ? `Used ${used}` : 'Not used yet'}`}
                onPress={() => confirmRemoval({
                  title: `Disconnect ${item.name}?`, detail: `It loses access to ${workspaceName(item.workspaceId)} right away. You can connect it again later.`, action: 'Disconnect',
                  failed: 'Could not disconnect', run: () => mobileOverlayAppClient.mcpAccess.revoke(item.id),
                })} />
            )
          })}
        </Group>
      ) : null}
      <Group label="Add one" inset={16} hint="They can use the files, notes and memories you allow. You choose when you sign in.">
        {MCP_GUIDE_APPS.map((item) => <GroupRow key={item.value} title={item.label} onPress={() => setApp(item.value)} />)}
        <GroupRow title="Something else" onPress={() => setToken(true)} />
      </Group>
      <ChoiceSheet visible={app !== null} title={MCP_GUIDE_APPS.find((item) => item.value === app)?.label ?? ''} hint={app ? mcpGuide(app, ENDPOINT).text.replace('the address above', 'the address below') : undefined} onClose={() => setApp(null)}>
        <CopyLine label="Overlay address" value={ENDPOINT} />
        {app && mcpGuide(app, ENDPOINT).snippet ? <CopyLine label={mcpGuide(app, ENDPOINT).snippet!.label} value={mcpGuide(app, ENDPOINT).snippet!.value} /> : null}
      </ChoiceSheet>
      {token ? <TokenSheet workspaceId={workspaceId} role={workspaces.find((workspace) => workspace.id === workspaceId)?.role ?? 'member'} onClose={() => setToken(false)} /> : null}
    </SettingsPage>
  )
}

/** Text to paste somewhere else, with a button that copies it. */
function CopyLine({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme()
  const [copied, setCopied] = useState(false)
  return (
    <View>
      <T style={{ color: theme.muted, fontSize: 14, fontFamily: 'GeistMedium', paddingHorizontal: 12, paddingBottom: 8 }}>{label}</T>
      <View style={{ borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, padding: 16, gap: 14 }}>
        <T selectable style={{ color: theme.foreground, fontSize: 15, lineHeight: 21 }}>{value}</T>
        <PillButton label={copied ? 'Copied' : 'Copy'} onPress={() => void Clipboard.setStringAsync(value).then(() => setCopied(true))} />
      </View>
    </View>
  )
}

const DAYS = [{ days: 30, label: '30 days' }, { days: 90, label: '90 days' }, { days: 365, label: '1 year' }] as const

/** Makes a token for an app that can't sign in. It is shown once. */
function TokenSheet({ workspaceId, role, onClose }: { workspaceId: string; role: string; onClose: () => void }) {
  const { theme } = useTheme()
  const [name, setName] = useState('')
  const [access, setAccess] = useState<McpAccessLevel>('read')
  const [days, setDays] = useState<number>(90)
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  if (token) {
    return (
      <ChoiceSheet visible title="Your token" hint="Copy it now. It isn’t shown again." onClose={onClose}>
        <CopyLine label="Token" value={token} />
        <CopyLine label="Overlay address" value={ENDPOINT} />
      </ChoiceSheet>
    )
  }
  const create = () => {
    if (busy) return
    setBusy(true)
    mobileOverlayAppClient.mcpAccess.createToken({ ...(name.trim() ? { name: name.trim() } : {}), workspaceId, access, ttlDays: days })
      .then((result) => setToken(result.token))
      .catch((reason: unknown) => Alert.alert('No token yet', errorText(reason, 'Try again in a moment.')))
      .finally(() => setBusy(false))
  }
  return (
    <ChoiceSheet visible title="Another app" hint="Make a token for an app that can’t sign in to Overlay." onClose={onClose}>
      <Field placeholder="Name" accessibilityLabel="Name" value={name} maxLength={80} onChangeText={setName} returnKeyType="done" />
      <Group label="What it can do" inset={16}>
        {MCP_ACCESS_LEVELS.filter((level) => canGrantMcpAccess(level, role)).map((level) => (
          <GroupRow key={level} title={MCP_ACCESS_LABEL[level]} chosen={level === access} onPress={() => { hapticSelect(); setAccess(level) }} />
        ))}
      </Group>
      <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 16, marginTop: -8 }}>{MCP_ACCESS_DESCRIPTION[access]}</T>
      <Group label="Works for" inset={16}>
        {DAYS.map((choice) => <GroupRow key={choice.days} title={choice.label} chosen={choice.days === days} onPress={() => { hapticSelect(); setDays(choice.days) }} />)}
      </Group>
      <PillButton label="Make a token" busy={busy} onPress={create} />
    </ChoiceSheet>
  )
}
