import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Switch, View } from 'react-native'
import { Stack, useFocusEffect, useRouter } from 'expo-router'
import type { McpServerSummary, SkillSummary } from '@overlay/app-core'
import { useTheme } from '../../hooks/useTheme'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useMode } from '../../contexts/ModeContext'
import { extensionsChanged } from '../../lib/changeSignal'
import { hapticSelect } from '../../lib/haptics'
import { ResourceState } from '../knowledge/ResourceViews'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { T } from '../shell/primitives'
import { FeatureGate } from '../ui/FeatureGate'
import { Group, Hint } from '../ui/Grouped'
import { NativePageSheet } from '../ui/NativePageSheet'
import { SkeletonRows } from '../ui/Skeleton'
import { listMcpServers, listSkills, updateMcpServer, updateSkill, type IntegrationScope } from '../../services/integrationsService'
import { AppCatalog } from './AppCatalog'
import { primeRecord } from './ExtensionForms'
import { McpDetailSheet } from './McpDetailSheet'

type ToolTab = 'apps' | 'skills' | 'mcps'
const TABS = [{ label: 'Apps', value: 'apps' }, { label: 'Skills', value: 'skills' }, { label: 'MCPs', value: 'mcps' }] as const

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
  const router = useRouter()
  const [tab, setTab] = useState<ToolTab>('apps')
  const [server, setServer] = useState<McpServerSummary | null>(null)
  const requestScope = useMemo(() => ({ workspaceId, scope }), [workspaceId, scope])
  const tabs = <NativeSegmented value={tab} options={TABS} onChange={setTab} />
  return (
    <>
      {tab === 'apps' ? null : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            accessibilityLabel={tab === 'skills' ? 'New skill' : 'New MCP server'}
            onPress={() => router.push(tab === 'skills' ? '/skill-edit' : '/mcp-edit')}
          />
        </Stack.Toolbar>
      )}
      {tab === 'apps' ? <AppCatalog scope={requestScope} header={tabs} /> : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>
          {tabs}
          {tab === 'skills' ? (
            <SwitchList<SkillSummary>
              key="skills"
              load={listSkills}
              change={(skill, enabled) => updateSkill(skill._id, { enabled })}
              detail={skill => skill.description}
              hint="Tap a skill to change it."
              empty="No skills yet. A skill is a set of instructions Overlay can use again. Add one with +."
              onOpen={skill => { primeRecord(skill); router.push({ pathname: '/skill-edit', params: { id: skill._id } }) }}
            />
          ) : (
            <SwitchList<McpServerSummary>
              key="mcps"
              load={listMcpServers}
              change={(mcp, enabled) => updateMcpServer(mcp._id, { enabled })}
              detail={mcp => mcp.authType === 'oauth' && mcp.oauthStatus !== 'connected' ? 'Needs sign-in' : mcp.url}
              hint="Tap a server for its connection and sign-in."
              empty="No MCP servers yet. They give Overlay more tools. Add one with +."
              onOpen={setServer}
            />
          )}
        </ScrollView>
      )}
      <NativePageSheet title={server?.name || 'MCP server'} visible={Boolean(server)} onClose={() => setServer(null)}>
        <McpDetailSheet
          visible={Boolean(server)}
          server={server}
          onClose={() => setServer(null)}
          onEdit={() => {
            if (server) { primeRecord(server); router.push({ pathname: '/mcp-edit', params: { id: server._id } }) }
            setServer(null)
          }}
          onChanged={() => extensionsChanged.notify()}
        />
      </NativePageSheet>
    </>
  )
}

/** Skills or MCP servers: a tap opens one, its switch turns it on or off. */
function SwitchList<Item extends { _id: string; name: string; enabled?: boolean }>({ load, change, detail, hint, empty, onOpen }: {
  load: () => Promise<Item[]>
  change: (item: Item, enabled: boolean) => Promise<void>
  detail: (item: Item) => string | undefined
  hint: string
  empty: string
  onOpen: (item: Item) => void
}) {
  const { theme, isDark } = useTheme()
  const [items, setItems] = useState<Item[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(() => load().then(
    rows => { setItems(rows); setError(null) },
    () => setError('Could not load this list.'),
  ), [load])
  useFocusEffect(useCallback(() => { void refresh() }, [refresh]))
  useEffect(() => extensionsChanged.subscribe(() => { void refresh() }), [refresh])

  const flip = async (item: Item, enabled: boolean) => {
    hapticSelect()
    const set = (value: boolean) => setItems(rows => rows?.map(row => row._id === item._id ? { ...row, enabled: value } : row) ?? null)
    set(enabled)
    try {
      await change(item, enabled)
      setError(null)
    } catch {
      set(!enabled)
      setError(`Could not change ${item.name}. Try again.`)
    }
  }

  if (!items) return error ? <ResourceState theme={theme} error={error} onRetry={() => void refresh()} /> : <SkeletonRows rows={5} />
  if (!items.length) return <Hint>{empty}</Hint>
  return (
    <View>
      <Group inset={16}>
        {items.map(item => (
          <View key={item._id} style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 16 }}>
            <Pressable
              accessible
              accessibilityRole="button"
              accessibilityLabel={[item.name, detail(item)].filter(Boolean).join(', ')}
              onPress={() => onOpen(item)}
              style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 60, justifyContent: 'center', paddingLeft: 16, paddingRight: 12, paddingVertical: 10, opacity: pressed ? 0.6 : 1 })}
            >
              <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{item.name}</T>
              {detail(item) ? <T numberOfLines={2} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{detail(item)}</T> : null}
            </Pressable>
            <Switch accessibilityLabel={`${item.name} on`} value={item.enabled !== false} onValueChange={value => void flip(item, value)} trackColor={{ true: isDark ? '#8E8E93' : (theme.foreground as string) }} />
          </View>
        ))}
      </Group>
      <Hint>{error ?? hint}</Hint>
    </View>
  )
}
