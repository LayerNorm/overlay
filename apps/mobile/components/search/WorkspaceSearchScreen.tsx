import React, { useEffect, useState } from 'react'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAuth } from '../../contexts/AuthContext'
import { useMode } from '../../contexts/ModeContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useShellChats } from '../../hooks/useShellData'
import { useTheme } from '../../hooks/useTheme'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { errorText } from '../../lib/errorText'
import { fileSymbol, fileTypeLabel } from '../../lib/fileKinds'
import { hapticSelect } from '../../lib/haptics'
import { markedParts } from './markedParts'
import { openConversationDestination } from '../../lib/notificationRouting'
import { dueLabel, toWorkDate, WORK_STATUS_LABELS } from '../../lib/work'
import { getRequestWorkspaceId } from '../../services/appApi'
import { createDirectMessage } from '../../services/collaborationService'
import { api } from '../../services/convexClient'
import { openAgentThread } from '../../services/shellService'
import { SymbolAvatar } from '../chat/ConversationRow'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { useResourceScope } from '../knowledge/ResourceScreens'
import { Press } from '../motion/Press'
import { LIST_GLIDE } from '../motion/transitions'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Field } from '../ui/Field'
import { SkeletonRows } from '../ui/Skeleton'
import { WorkStatusIcon } from '../work/WorkParts'
import { useRecentSearches } from './recentSearches'

const SIZE = 42
/** How many of each kind show before "Show all". */
const SHOWN = 6

type Result = { id: string; title: string; detail: string; picture: React.ReactNode; open: () => void }

/** Words with the typed letters standing out. */
function Marked({ text, query, size, color, lineHeight }: { text: string; query: string; size: number; color: string; lineHeight: number }) {
  const { theme } = useTheme()
  return (
    <T numberOfLines={1} style={{ color, fontSize: size, lineHeight }}>
      {markedParts(text, query).map((part, index) => part.marked
        ? <T key={index} style={{ fontSize: size, fontFamily: 'GeistSemibold', color: theme.foreground }}>{part.text}</T>
        : part.text)}
    </T>
  )
}

/** Search everything in this workspace. Before you type, it has what you searched for and used last. */
export function WorkspaceSearchScreen() {
  const { workspaceId, isDark, theme, router, top } = useResourceScope()
  const { user } = useAuth()
  const { mode } = useMode()
  const { bottom } = useSafeAreaInsets()
  const [typed, setTyped] = useState('')
  const [asked, setAsked] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const { recent, remember, clear } = useRecentSearches(user?.id, workspaceId)
  // What is already on the phone answers as you type; the server is asked once you pause.
  const query = typed.trim().replace(/^@/, '')
  const needle = query.toLowerCase()
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query), 180)
    return () => clearTimeout(timer)
  }, [query])
  const deep = asked.length >= 2
  const scope = workspaceId ? { workspaceId } : null
  const { agents } = useAgentDirectory(workspaceId, 0, mode)
  const { chats } = useShellChats(workspaceId, mode)
  const found = useLiveResource(api.search.browse.mentions, scope && (deep || !asked) ? { ...scope, query: asked } : null)
  const work = useLiveResource(api.work.browse.list, scope && asked ? scope : null)
  const people = useLiveResource(api.collaboration.management.view, scope && asked ? { ...scope, view: 'people' } : null)
  const today = toWorkDate(new Date())
  const hit = (text: string) => text.toLowerCase().includes(needle)

  const leave = (destination: () => void) => {
    hapticSelect()
    if (needle) remember(query)
    destination()
  }
  const go = (operation: (scope: string) => Promise<unknown>) => {
    if (!workspaceId || getRequestWorkspaceId() !== workspaceId) return
    void operation(workspaceId).catch((reason: unknown) => {
      if (getRequestWorkspaceId() === workspaceId) Alert.alert('Could not open it', errorText(reason, 'Try again in a moment.'))
    })
  }
  const openRoom = (room: { conversationId: string } | null | undefined) => {
    if (room && getRequestWorkspaceId() === workspaceId) router.push(`/dm/${room.conversationId}` as never)
  }
  const symbol = (name: string) => <SymbolAvatar symbol={name} size={SIZE} />

  const agentRows: Result[] = (agents ?? []).filter((agent) => hit(agent.name)).map((agent) => ({
    id: `agent:${agent.id}`, title: agent.name, detail: agentRoleLine(agent) ?? 'Agent',
    picture: <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={SIZE} />,
    open: () => go(async (id) => openRoom(await openAgentThread(id, agent.id))),
  }))
  const chatRows: Result[] = chats.filter((chat) => hit(chat.title)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).map((chat) => ({
    id: chat.id, title: chat.title || 'New chat', detail: chat.kind === 'channel' ? 'Channel' : chat.kind === 'dm' ? 'Messages' : 'Chat',
    picture: chat.kind === 'dm' ? <MemberAvatar name={chat.title} size={SIZE} /> : symbol(chat.kind === 'channel' ? 'number' : 'bubble.left'),
    open: () => void openConversationDestination(router, chat.id),
  }))
  const server = found.data
  const fileRows: Result[] = (server?.files ?? []).map((file) => ({
    id: `file:${file.id}`, title: file.name, detail: fileTypeLabel(file), picture: symbol(fileSymbol(file)), open: () => router.push(`/file/${file.id}` as never),
  }))
  const personRows: Result[] = []
  const taskRows: Result[] = []
  const automationRows: Result[] = []
  if (needle) {
    const listed = new Set(chatRows.map((row) => row.id))
    for (const row of deep ? server?.chats ?? [] : [])
      if (!listed.has(row.id)) chatRows.push({ id: row.id, title: row.title, detail: 'Chat', picture: symbol('bubble.left'), open: () => void openConversationDestination(router, row.id) })
    for (const row of people.data?.items ?? []) {
      if (row.kind !== 'member' || !row.principalId || row.principalId === people.data?.currentPrincipalId || row.principalType === 'agent' || !hit(row.name)) continue
      const principalId = row.principalId
      personRows.push({ id: `person:${row.id}`, title: row.name, detail: 'Person', picture: <MemberAvatar name={row.name} photoUrl={row.photoUrl} size={SIZE} />, open: () => go(async (id) => openRoom(await createDirectMessage(id, { principalIds: [principalId] }))) })
    }
    for (const row of work.data ?? [])
      if (hit(row.title)) taskRows.push({
        id: `work:${row.id}`, title: row.title, detail: row.status !== 'done' && row.dueDate ? dueLabel(row.dueDate, today) : WORK_STATUS_LABELS[row.status],
        picture: <View style={{ width: SIZE, alignItems: 'center' }}><WorkStatusIcon status={row.status} theme={theme} size={24} /></View>,
        open: () => router.push({ pathname: '/work/[id]', params: { id: row.id } }),
      })
    for (const row of deep ? server?.automations ?? [] : [])
      automationRows.push({ id: `automation:${row.id}`, title: row.name || 'Automation', detail: row.description || 'Automation', picture: symbol('clock'), open: () => router.push({ pathname: '/automations', params: { id: row.id } }) })
  }
  const sections = (needle
    ? [
      { label: 'Agents', rows: agentRows },
      { label: 'People', rows: personRows },
      { label: 'Threads and chats', rows: chatRows },
      { label: 'Files', rows: deep ? fileRows : [] },
      { label: 'Work', rows: taskRows },
      { label: 'Automations', rows: automationRows },
    ]
    : [
      { label: 'Agents', rows: agentRows.slice(0, 4) },
      { label: 'Recent', rows: chatRows.slice(0, 4) },
      { label: 'Files', rows: asked ? [] : fileRows.slice(0, 3) },
    ]).filter((section) => section.rows.length)
  const settled = query === asked && !(deep && found.loading) && !(asked && (work.loading || people.loading)) && agents !== undefined
  const error = asked ? found.error ?? work.error : undefined

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: top + 4, paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <Field
            symbol="magnifyingglass" placeholder="Search" accessibilityLabel="Search" autoFocus autoCapitalize="none" autoCorrect={false}
            returnKeyType="search" clearButtonMode="while-editing" value={typed}
            onChangeText={(text) => { setTyped(text); setOpen(null) }}
            onSubmitEditing={() => remember(query)}
          />
        </View>
        <Press
          accessibilityLabel="Close search"
          onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)/agents') }}
          style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}
        >
          <Image alt="" source="sf:xmark" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.foreground as string} />
        </Press>
      </View>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom + 24 }}
      >
        {!needle && recent.length ? (
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Label>Recent searches</Label>
              <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches" hitSlop={10} onPress={clear} style={{ paddingHorizontal: 18, paddingTop: 5 }}>
                <T style={{ color: theme.muted, fontSize: 14 }}>Clear</T>
              </Pressable>
            </View>
            {recent.map((text) => (
              <Pressable
                key={text}
                accessibilityRole="button"
                accessibilityLabel={`Search for ${text}`}
                onPress={() => { hapticSelect(); setTyped(text) }}
                style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
              >
                <View style={{ width: SIZE, alignItems: 'center' }}><Image alt="" source="sf:clock.arrow.circlepath" style={{ width: 18, height: 18 }} contentFit="contain" tintColor={theme.muted as string} /></View>
                <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 17 }}>{text}</T>
              </Pressable>
            ))}
          </View>
        ) : null}
        {sections.map(({ label, rows }) => {
          const all = open === label
          return (
            <Animated.View key={label} layout={LIST_GLIDE}>
              <Label>{label}</Label>
              {(all ? rows : rows.slice(0, SHOWN)).map((result) => (
                <Pressable
                  key={result.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${result.title}, ${result.detail}`}
                  onPress={() => leave(result.open)}
                  style={({ pressed }) => ({ minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 8, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
                >
                  {result.picture}
                  <View style={{ flex: 1, gap: 1 }}>
                    <Marked text={result.title} query={query} size={17} lineHeight={22} color={theme.foreground} />
                    <Marked text={result.detail} query={query} size={14.5} lineHeight={20} color={theme.muted} />
                  </View>
                </Pressable>
              ))}
              {!all && rows.length > SHOWN ? (
                <Pressable accessibilityRole="button" onPress={() => { hapticSelect(); setOpen(label) }} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingLeft: 18 + SIZE + 14, opacity: pressed ? 0.6 : 1 })}>
                  <T style={{ color: theme.muted, fontSize: 15, fontFamily: 'GeistMedium' }}>{`Show all ${rows.length}`}</T>
                </Pressable>
              ) : null}
            </Animated.View>
          )
        })}
        {error && sections.length ? <T style={{ color: theme.muted, fontSize: 14, padding: 18 }}>Some results could not load. Check your connection.</T> : null}
        {!sections.length && !settled ? <View style={{ paddingHorizontal: 18, paddingTop: 16 }}><SkeletonRows rows={6} avatar /></View> : null}
        {!sections.length && settled && (needle || error) ? (
          <View style={{ paddingTop: 70 }}>
            {error
              ? <CreatureEmpty title="Search could not load" detail="Check your connection and try again." shape="cloud" color="#64748b" />
              : <CreatureEmpty title="Nothing found" detail="Try a shorter word." shape="circle" color="#14b8a6" />}
          </View>
        ) : null}
      </ScrollView>
    </View>
  )
}

function Label({ children }: { children: string }) {
  const { theme } = useTheme()
  return <T accessibilityRole="header" style={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6, fontSize: 14, fontFamily: 'GeistMedium', color: theme.muted }}>{children}</T>
}
