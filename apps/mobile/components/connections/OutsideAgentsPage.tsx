import React, { useState } from 'react'
import { Alert, View } from 'react-native'
import { Image } from 'expo-image'
import type { McpAgentResource } from '@overlay/api-client'
import { MCP_AGENT_AVAILABILITY_LABEL, mcpAgentAvailability } from '../../../../src/shared/mcp/agent-network'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useNow } from '../../hooks/useNow'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { api } from '../../services/convexClient'
import { mobileOverlayAppClient } from '../../services/overlayClient'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { PageLoading, SettingsPage, confirmRemoval, useChange } from '../ui/SettingsPage'
import { useConnectionScope } from './ConnectionsPage'

/** Settings › Connections › Agents from outside: requests to join, and the ones that did (internal/develop/agent-to-agent.md). */
export function OutsideAgentsPage() {
  const { theme } = useTheme()
  const workspaceId = useConnectionScope()
  const outside = useLiveResource(api.integrations.mcpBrowse.outsideAgents, workspaceId ? { workspaceId } : null)
  const now = useNow()
  const { change, shown } = useChange()
  const [busy, setBusy] = useState<string | null>(null)
  if (outside.error) return <SettingsPage fill><CreatureEmpty title="Could not load these agents" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={outside.retry} /></SettingsPage>
  if (outside.loading || !workspaceId) return <SettingsPage><PageLoading /></SettingsPage>
  const agents = outside.data?.agents ?? []
  const canApprove = Boolean(outside.data?.canApprove)
  if (!agents.length) {
    return <SettingsPage fill><CreatureEmpty title="No agents from outside" detail="An agent in ChatGPT, Claude or another app can ask to join. You decide here." shape="cloud" color="#7c9cf5" /></SettingsPage>
  }
  const act = (agent: McpAgentResource, action: 'approve' | 'decline' | 'pause' | 'resume' | 'remove') => mobileOverlayAppClient.mcpAccess.updateAgent({ id: agent.id, action })
  const answer = (agent: McpAgentResource, action: 'approve' | 'decline') => {
    if (busy) return
    setBusy(agent.id)
    act(agent, action).catch((reason: unknown) => Alert.alert('Not saved', errorText(reason, 'Try again in a moment.'))).finally(() => setBusy(null))
  }
  const remove = (agent: McpAgentResource) => confirmRemoval({
    title: `Remove ${agent.name}?`, detail: 'It leaves the workspace and can’t read or post anymore. Its past messages stay.', action: 'Remove', failed: 'Not removed', run: () => act(agent, 'remove'),
  })
  const pending = agents.filter((agent) => agent.status === 'pending')
  const joined = agents.filter((agent) => agent.status === 'approved')
  const state = (agent: McpAgentResource) => agent.paused ? 'Paused'
    : MCP_AGENT_AVAILABILITY_LABEL[mcpAgentAvailability({ ...(agent.lastSeenAt === null ? {} : { lastSeenAt: agent.lastSeenAt }), paused: false, now })]
  const mine = joined.filter((agent) => agent.ownedByYou || canApprove)
  return (
    <SettingsPage>
      {pending.length ? (
        <View style={{ gap: 12 }}>
          <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 16, marginBottom: -4 }}>Waiting for you</T>
          {pending.map((agent) => (
            <View key={agent.id} style={{ borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, padding: 16, gap: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.border }}>
                  <Image alt="" source="sf:person.crop.circle.badge.plus" style={{ width: 20, height: 18 }} contentFit="contain" tintColor={theme.foreground as string} />
                </View>
                <View style={{ flex: 1 }}>
                  <T style={{ color: theme.foreground, fontSize: 17, lineHeight: 23, fontFamily: 'GeistSemibold' }}>{agent.name}</T>
                  <T style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{canApprove ? 'Wants to join this workspace' : 'Waiting for an owner or admin'}</T>
                </View>
              </View>
              {agent.description ? <T style={{ color: theme.foreground, fontSize: 16, lineHeight: 22 }}>{agent.description}</T> : null}
              {canApprove ? (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1 }}><PillButton label="Decline" variant="secondary" disabled={busy !== null} onPress={() => answer(agent, 'decline')} /></View>
                  <View style={{ flex: 1 }}><PillButton label="Allow" busy={busy === agent.id} disabled={busy !== null} onPress={() => answer(agent, 'approve')} /></View>
                </View>
              ) : <PillButton label="Take back the request" variant="secondary" onPress={() => remove(agent)} />}
            </View>
          ))}
        </View>
      ) : null}
      {joined.length ? (
        <Group label="Connected" hint={mine.length ? 'Turn one off to pause it.' : undefined}>
          {joined.map((agent) => agent.ownedByYou || canApprove
            ? <GroupRow key={agent.id} symbol="person.2" title={agent.name} detail={state(agent)} on={shown(agent.id, !agent.paused)} onToggle={(on) => void change(agent.id, on, () => act(agent, on ? 'resume' : 'pause'))} />
            : <GroupRow key={agent.id} symbol="person.2" title={agent.name} detail={state(agent)} />)}
        </Group>
      ) : null}
      {mine.length ? <Group inset={16}>{mine.map((agent) => <GroupRow key={agent.id} title={`Remove ${agent.name}`} destructive onPress={() => remove(agent)} />)}</Group> : null}
    </SettingsPage>
  )
}
