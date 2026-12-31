import React, { useMemo, useState } from 'react'
import { ScrollView } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useTheme } from '../../hooks/useTheme'
import { useCanCreate } from '../../hooks/useExtensions'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useMode } from '../../contexts/ModeContext'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { FeatureGate } from '../ui/FeatureGate'
import type { IntegrationScope } from '../../services/integrationsService'
import { AppCatalog } from './AppCatalog'
import { McpServers } from './McpServers'
import { MiniApps } from './MiniApps'
import { Skills } from './Skills'

type ToolTab = 'connectors' | 'skills' | 'apps' | 'mcps'
/** Named as on the web, whose links carry `?view=`. */
const TABS = [{ label: 'Apps', value: 'connectors' }, { label: 'Skills', value: 'skills' }, { label: 'Mini-apps', value: 'apps' }, { label: 'MCP', value: 'mcps' }] as const

export function ToolsScreen(): React.ReactElement {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace()
  const { isFeatureEnabled } = useAppSession()
  // Extensions follow the app's Workspace | Personal mode: your own accounts
  // and skills in Personal, the workspace's in Workspace.
  const { mode } = useMode()
  if (!isFeatureEnabled('extensions')) return <FeatureGate title="Extensions are turned off" />
  if (!activeWorkspaceId) return <FeatureGate title="Choose a workspace to view extensions" />
  const canShare = Boolean(activeWorkspace && activeWorkspace.kind !== 'personal')
  const scope: IntegrationScope = canShare ? mode : 'personal'
  return <ScopedToolsScreen key={activeWorkspaceId + ':' + scope} workspaceId={activeWorkspaceId} scope={scope} />
}

function ScopedToolsScreen({ workspaceId, scope }: { workspaceId: string; scope: IntegrationScope }): React.ReactElement {
  const { theme } = useTheme()
  const { view } = useLocalSearchParams<{ view?: string }>()
  const [tab, setTab] = useState<ToolTab>(TABS.find(item => item.value === view)?.value ?? 'connectors')
  const requestScope = useMemo(() => ({ workspaceId, scope }), [workspaceId, scope])
  const canAdd = useCanCreate()('extension', scope)
  const tabs = <NativeSegmented value={tab} options={TABS} onChange={setTab} />
  if (tab === 'connectors') return <AppCatalog scope={requestScope} header={tabs} />
  return (
    <ScrollView key={tab} contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>
      {tabs}
      {tab === 'skills' ? <Skills view={scope} canAdd={canAdd} /> : tab === 'apps' ? <MiniApps view={scope} canAdd={canAdd} /> : <McpServers view={scope} canAdd={canAdd} />}
    </ScrollView>
  )
}
