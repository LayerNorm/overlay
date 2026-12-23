import React, { useEffect, useState } from 'react'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import { useHeaderHeight } from '@react-navigation/elements'
import { Stack } from 'expo-router'
import { api } from '../../services/convexClient'
import { useMode } from '../../contexts/ModeContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { useShellChats } from '../../hooks/useShellData'
import { errorText } from '../../lib/errorText'
import { hapticSelect } from '../../lib/haptics'
import { openConversationDestination } from '../../lib/notificationRouting'
import { getRequestWorkspaceId } from '../../services/appApi'
import { createDirectMessage } from '../../services/collaborationService'
import { openAgentThread } from '../../services/shellService'
import { agentRoleLine } from '../agents/AgentDirectory'
import { SymbolAvatar } from '../chat/ConversationRow'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { useResourceScope } from '../knowledge/ResourceScreens'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Field } from '../ui/Field'
import { SkeletonRows } from '../ui/Skeleton'

const FILTERS = ['All', 'Agents', 'Chats', 'Work', 'Files', 'Automations'] as const
type Filter = (typeof FILTERS)[number]
const FILTER_ICONS: Record<Filter, string> = { All: 'square.grid.2x2', Agents: 'person.2', Chats: 'bubble.left', Work: 'checklist', Files: 'doc', Automations: 'clock' }
const SIZE = 42

type Result = { id: string; kind: Exclude<Filter, 'All'>; title: string; detail: string; picture: React.ReactNode; open: () => void }

/** The typed letters stand out inside a result's name. */
function Marked({ text, query }: { text: string; query: string }) {
  const { theme } = useTheme()
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
  return (
    <T numberOfLines={1} style={{ color: at < 0 ? theme.foreground : theme.muted, fontSize: 17, lineHeight: 22 }}>
      {at < 0 ? text : <>{text.slice(0, at)}<T style={{ fontSize: 17, fontFamily: 'GeistSemibold', color: theme.foreground }}>{text.slice(at, at + query.length)}</T>{text.slice(at + query.length)}</>}
    </T>
  )
}

/** Search everything in this workspace. Before you type, it lists your agents and chats. */
export function WorkspaceSearchScreen() {
  const { workspaceId, isDark, theme, router } = useResourceScope()
  const { mode } = useMode()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const headerHeight = useHeaderHeight()
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim().replace(/^@/, '')), 200)
    return () => clearTimeout(timer)
  }, [query])
  const deep = debounced.length >= 2
  const scope = workspaceId ? { workspaceId } : null
  const { agents } = useAgentDirectory(workspaceId, 0, mode)
  const { chats } = useShellChats(workspaceId, mode)
  const found = useLiveResource(api.search.browse.mentions, scope && deep ? { ...scope, query: debounced } : null)
  const work = useLiveResource(api.work.browse.list, scope && debounced ? scope : null)
  const people = useLiveResource(api.collaboration.management.view, scope && debounced ? { ...scope, view: 'people' } : null)
  const needle = debounced.toLowerCase()

  const go = (operation: (scope: string) => Promise<unknown>) => {
    if (!workspaceId || getRequestWorkspaceId() !== workspaceId) return
    hapticSelect()
    void operation(workspaceId).catch((reason: unknown) => {
      if (getRequestWorkspaceId() === workspaceId) Alert.alert('Could not open it', errorText(reason, 'Try again in a moment.'))
    })
  }
  const openRoom = (room: { conversationId: string } | null | undefined) => {
    if (room && getRequestWorkspaceId() === workspaceId) router.push(`/dm/${room.conversationId}` as never)
  }
  const symbol = (name: string) => <SymbolAvatar symbol={name} size={SIZE} />

  const results: Result[] = []
  for (const agent of agents ?? []) {
    if (needle && !agent.name.toLowerCase().includes(needle)) continue
    results.push({
      id: `agent:${agent.id}`, kind: 'Agents', title: agent.name, detail: agentRoleLine(agent) ?? 'Agent',
      picture: <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={SIZE} />,
      open: () => go(async (id) => openRoom(await openAgentThread(id, agent.id))),
    })
  }
  const listed = chats.filter((chat) => !needle || chat.title.toLowerCase().includes(needle))
  const seen = new Set(listed.map((chat) => chat.id))
  for (const chat of listed) {
    results.push({
      id: chat.id, kind: 'Chats', title: chat.title || 'New chat', detail: chat.kind === 'channel' ? 'Channel' : chat.kind === 'dm' ? 'Messages' : 'Chat',
      picture: chat.kind === 'dm' ? <MemberAvatar name={chat.title} size={SIZE} /> : symbol(chat.kind === 'channel' ? 'number' : 'bubble.left'),
      open: () => { hapticSelect(); void openConversationDestination(router, chat.id) },
    })
  }
  if (needle) {
    for (const row of deep ? found.data?.chats ?? [] : []) {
      if (seen.has(row.id)) continue
      results.push({ id: row.id, kind: 'Chats', title: row.title, detail: 'Chat', picture: symbol('bubble.left'), open: () => { hapticSelect(); void openConversationDestination(router, row.id) } })
    }
    for (const row of people.data?.items ?? []) {
      if (row.kind !== 'member' || !row.principalId || row.principalId === people.data?.currentPrincipalId || !row.name.toLowerCase().includes(needle)) continue
      const principalId = row.principalId
      results.push({ id: `person:${row.id}`, kind: 'Chats', title: row.name, detail: 'Person', picture: <MemberAvatar name={row.name} size={SIZE} />, open: () => go(async (id) => openRoom(await createDirectMessage(id, { principalIds: [principalId] }))) })
    }
    for (const row of work.data ?? []) {
      if (!row.title.toLowerCase().includes(needle)) continue
      results.push({ id: `work:${row.id}`, kind: 'Work', title: row.title, detail: 'Task', picture: symbol('checklist'), open: () => router.push({ pathname: '/work/[id]', params: { id: row.id } }) })
    }
    for (const row of deep ? found.data?.files ?? [] : [])
      results.push({ id: `file:${row.id}`, kind: 'Files', title: row.name, detail: 'File', picture: symbol('doc'), open: () => router.push(`/file/${row.id}` as never) })
    for (const row of deep ? found.data?.automations ?? [] : [])
      results.push({ id: `automation:${row.id}`, kind: 'Automations', title: row.name || 'Automation', detail: row.description || 'Automation', picture: symbol('clock'), open: () => router.push({ pathname: '/automations', params: { id: row.id } }) })
  }
  const shown = filter === 'All' ? results : results.filter((result) => result.kind === filter)
  const current = query.trim().replace(/^@/, '') === debounced
  const loading = !current || (deep && found.loading) || agents === undefined
  const error = deep ? found.error : undefined

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon={filter === 'All' ? 'line.3.horizontal.decrease' : 'line.3.horizontal.decrease.circle.fill'} accessibilityLabel={`Show ${filter}`}>
          {FILTERS.map((item) => (
            <Stack.Toolbar.MenuAction key={item} icon={FILTER_ICONS[item] as never} isOn={item === filter} onPress={() => setFilter(item)}>{item}</Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <View style={{ paddingTop: headerHeight + 8, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: theme.background }}>
        <Field symbol="magnifyingglass" placeholder="Search" accessibilityLabel="Search" autoFocus autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing" value={query} onChangeText={setQuery} />
      </View>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ flexGrow: 1, paddingTop: 6, paddingBottom: 32 }}
      >
        {shown.map((result) => (
          <Pressable
            key={result.id}
            accessibilityRole="button"
            accessibilityLabel={`${result.title}, ${result.detail}`}
            onPress={result.open}
            style={({ pressed }) => ({ minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
          >
            {result.picture}
            <View style={{ flex: 1, gap: 1 }}>
              <Marked text={result.title} query={debounced} />
              <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14.5, lineHeight: 20 }}>{result.detail}</T>
            </View>
          </Pressable>
        ))}
        {!shown.length && loading ? <View style={{ paddingHorizontal: 18, paddingTop: 12 }}><SkeletonRows rows={6} avatar /></View> : null}
        {!shown.length && !loading ? (
          <View style={{ paddingTop: 70 }}>
            {error ? <CreatureEmpty title="Search could not load" detail="Check your connection and try again." shape="cloud" color="#64748b" />
              : filter !== 'All' && !needle && filter !== 'Agents' && filter !== 'Chats' ? <View style={{ alignItems: 'center' }}><T style={{ color: theme.muted, fontSize: 16 }}>{`Type to search ${filter === 'Work' ? 'tasks' : filter.toLowerCase()}`}</T></View>
                : <CreatureEmpty title="Nothing found" detail={needle ? 'Check the spelling, or try fewer letters.' : undefined} shape="circle" color="#14b8a6" />}
          </View>
        ) : null}
      </ScrollView>
    </>
  )
}
