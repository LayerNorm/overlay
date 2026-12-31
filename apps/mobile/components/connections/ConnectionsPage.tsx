import React from 'react'
import { View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useRouter } from 'expo-router'
import { GITHUB_PATH, SLACK_PATH } from '../../../../src/shared/brand/app-marks'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { api } from '../../services/convexClient'
import { Group, GroupRow } from '../ui/Grouped'
import { SettingsPage } from '../ui/SettingsPage'

/** The workspace the page reads, once the session can read it. */
export function useConnectionScope(): string | null {
  const { activeWorkspaceId } = useWorkspace()
  return useNativeDataReady() ? activeWorkspaceId : null
}

/** Slack's or GitHub's mark, in the text color. */
export function AppMark({ app, size = 20 }: { app: 'slack' | 'github'; size?: number }) {
  const { theme } = useTheme()
  return (
    <View style={{ width: Math.max(20, size), alignItems: 'center' }}>
      <Svg width={size} height={size} viewBox="0 0 24 24"><Path d={app === 'slack' ? SLACK_PATH : GITHUB_PATH} fill={theme.foreground as string} /></Svg>
    </View>
  )
}

/** Settings › Connections: Slack, GitHub, other AI apps that use Overlay, and agents from outside. */
export function ConnectionsPage() {
  const router = useRouter()
  const { mode } = useMode()
  const { capabilities } = useAppSession()
  const workspaceId = useConnectionScope()
  const args = workspaceId ? { workspaceId } : null
  const team = mode === 'workspace'
  const slack = useLiveResource(api.integrations.slack.status, team ? args : null)
  const github = useLiveResource(api.integrations.githubInstallations.list, args)
  const apps = useLiveResource(api.integrations.mcpBrowse.connections, workspaceId ? {} : null)
  const outside = useLiveResource(api.integrations.mcpBrowse.outsideAgents, args)
  const waiting = outside.data?.canApprove ? outside.data.agents.filter((agent) => agent.status === 'pending').length : 0
  const accounts = github.data?.length
  return (
    <SettingsPage>
      <Group>
        {team ? (
          <GroupRow picture={<AppMark app="slack" />} title="Slack" value={slack.data === undefined ? undefined : slack.data?.installation?.teamName ?? 'Off'} onPress={() => router.push('/connections/slack')} />
        ) : null}
        <GroupRow picture={<AppMark app="github" />} title="GitHub" value={accounts === undefined ? undefined : accounts === 0 ? 'Off' : accounts === 1 ? github.data?.[0].accountLogin : `${accounts} accounts`} onPress={() => router.push('/connections/github')} />
        {capabilities.webhooks && workspaceId ? <GroupRow symbol="arrow.triangle.branch" title="Webhooks" onPress={() => router.push('/settings?section=webhooks')} /> : null}
      </Group>
      <Group>
        <GroupRow symbol="square.on.square" title="Use Overlay in other apps" detail="ChatGPT, Claude, Cursor" value={apps.data?.length ? String(apps.data.length) : undefined} onPress={() => router.push('/connections/apps')} />
        <GroupRow symbol="person.2" title="Agents from outside" value={waiting ? `${waiting} waiting` : undefined} onPress={() => router.push('/connections/outside')} />
      </Group>
    </SettingsPage>
  )
}
