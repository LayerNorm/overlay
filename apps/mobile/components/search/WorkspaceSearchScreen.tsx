import React, { startTransition, useEffect, useState } from 'react'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAuth } from '../../contexts/AuthContext'
import { useMode, type AppMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useShellChats } from '../../hooks/useShellData'
import { useTextSearch } from '../../hooks/useTextSearch'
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
import { snippetText } from '../../../../src/shared/chat/search-text'
import { openAgentThread } from '../../services/shellService'
import { SymbolAvatar } from '../chat/ConversationRow'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { useResourceScope } from '../knowledge/ResourceScreens'
import { Press } from '../motion/Press'
import { LIST_GLIDE } from '../motion/transitions'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import type { SidebarChat } from '../shell/SidebarView'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { Chips } from '../ui/Chips'
import { Field } from '../ui/Field'
import { SkeletonRows } from '../ui/Skeleton'
import { WorkStatusIcon } from '../work/WorkParts'
import { useRecentSearches } from './recentSearches'

const SIZE = 42
/** How many of each kind show before "Show all". */
const SHOWN = 6

/** How far into its line a match may be before the line starts later. */
const LINE_BEFORE = 20

const KINDS = [
  { value: 'all', label: 'All' },
  { value: 'messages', label: 'Messages' },
  { value: 'threads', label: 'Threads' },
  { value: 'agents', label: 'Agents' },
  { value: 'files', label: 'Files' },
  { value: 'work', label: 'Work' },
  { value: 'skills', label: 'Skills' },
  { value: 'automations', label: 'Automations' },
] as const
type Kind = (typeof KINDS)[number]['value']

type Place = AppMode | 'both'
type Result = { id: string; title: string; detail: string; picture: React.ReactNode; open: () => void; scope: AppMode }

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

/**
 * Search everything in this workspace: names, and the words inside messages, threads and files, which open at the
 * match. Before you type, it has what you searched for and used last.
 */
export function WorkspaceSearchScreen() {
  const { workspaceId, isDark, theme, router, top } = useResourceScope()
  const { kind: wantedKind } = useLocalSearchParams<{ kind?: string }>()
  const { user } = useAuth()
  const { mode, canSwitch } = useMode()
  const { activeWorkspace } = useWorkspace()
  const { bottom } = useSafeAreaInsets()
  const [typed, setTyped] = useState('')
  // The field keeps its own text, so results that are slow to draw never put back an older one. A new key starts it over.
  const [field, setField] = useState({ key: 0, text: '' })
  const [asked, setAsked] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [kind, setKind] = useState<Kind>(() => KINDS.find((item) => item.value === wantedKind)?.value ?? 'all')
  const [chosenPlace, setPlace] = useState<Place | null>(null)
  // Without Workspace mode there is one place, so nothing to choose and nothing to leave out.
  const place: Place = canSwitch ? chosenPlace ?? mode : 'both'
  const inPlace = (scope: AppMode) => place === 'both' || place === scope
  const workspaceName = activeWorkspace?.name ?? 'Workspace'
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
  const shared = inPlace('workspace') ? workspaceId : null
  const own = inPlace('personal') ? workspaceId : null
  const sharedAgents = useAgentDirectory(shared, 0, 'workspace').agents
  const ownAgents = useAgentDirectory(own, 0, 'personal').agents
  const sharedChats = useShellChats(shared, 'workspace').chats
  const ownChats = useShellChats(own, 'personal').chats
  const found = useLiveResource(api.search.browse.mentions, scope && (deep || !asked) ? { ...scope, query: asked } : null)
  const text = useTextSearch(workspaceId, deep ? asked : '')
  const latest = useLiveResource(api.search.text.recent, scope && !asked ? scope : null)
  const work = useLiveResource(api.work.browse.list, scope && (asked || kind === 'work') ? scope : null)
  const people = useLiveResource(api.collaboration.management.view, shared && asked ? { workspaceId: shared, view: 'people' } : null)
  const wantsApps = Boolean(asked) || kind === 'skills'
  const sharedApps = useLiveResource(api.apps.appsBrowse.list, shared && wantsApps ? { workspaceId: shared, view: 'workspace' } : null)
  const ownApps = useLiveResource(api.apps.appsBrowse.list, own && wantsApps ? { workspaceId: own, view: 'personal' } : null)
  const today = toWorkDate(new Date())
  const hit = (words: string) => words.toLowerCase().includes(needle)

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
  const openChat = (id: string, messageId?: string) => void openConversationDestination(router, id, undefined, undefined, messageId)
  const symbol = (name: string) => <SymbolAvatar symbol={name} size={SIZE} />

  const agents = [
    ...(sharedAgents ?? []).map((agent) => ({ agent, scope: 'workspace' as const })),
    ...(ownAgents ?? []).map((agent) => ({ agent, scope: 'personal' as const })),
  ]
  const agentsById = new Map(agents.map(({ agent }) => [agent.id, agent]))
  const agentPicture = (id?: string) => {
    const agent = id ? agentsById.get(id) : undefined
    return agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={SIZE} /> : symbol('bubble.left')
  }
  const agentRows: Result[] = agents.filter(({ agent }) => hit(agent.name)).map(({ agent, scope }) => ({
    id: `agent:${agent.id}`, scope, title: agent.name, detail: agentRoleLine(agent) ?? 'Agent', picture: agentPicture(agent.id),
    open: () => go(async (id) => openRoom(await openAgentThread(id, agent.id))),
  }))
  const chats = new Map<string, { chat: SidebarChat; scope: AppMode }>([
    ...sharedChats.map((chat) => [chat.id, { chat, scope: 'workspace' }] as const),
    ...ownChats.map((chat) => [chat.id, { chat, scope: 'personal' }] as const),
  ])
  const chatPicture = (id: string) => {
    const chat = chats.get(id)?.chat
    return chat?.kind === 'dm' ? <MemberAvatar name={chat.title} size={SIZE} /> : symbol(chat?.kind === 'channel' ? 'number' : 'bubble.left')
  }
  const chatRows: Result[] = [...chats.values()].filter(({ chat }) => hit(chat.title)).sort((a, b) => (b.chat.at ?? 0) - (a.chat.at ?? 0)).map(({ chat, scope }) => ({
    id: chat.id, scope, title: chat.title || 'New chat', detail: chat.kind === 'channel' ? 'Channel' : chat.kind === 'dm' ? 'Messages' : 'Chat',
    picture: chatPicture(chat.id), open: () => openChat(chat.id),
  }))
  type Named = { conversationId: string; title: string; agentId?: string; agentName?: string; scope: AppMode }
  const threadRow = (thread: Named): Result => ({
    id: `thread:${thread.conversationId}`, scope: thread.scope, title: thread.title || 'New thread', detail: thread.agentName ? `Thread with ${thread.agentName}` : 'Thread',
    picture: agentPicture(thread.agentId), open: () => openChat(thread.conversationId),
  })
  const server = found.data
  const fileRow = (file: { id: string; name: string; scope: AppMode } & Parameters<typeof fileSymbol>[0], inside?: string): Result => ({
    id: `file:${file.id}`, scope: file.scope, title: file.name || 'Untitled', detail: inside ?? fileTypeLabel(file), picture: symbol(fileSymbol(file)),
    open: () => router.push({ pathname: file.kind === 'note' ? '/note/[id]' : '/file/[id]', params: { id: file.id } }),
  })
  const fileRows: Result[] = (server?.files ?? []).map((file) => fileRow(file))
  const openTasks = (work.data ?? []).filter((row) => (needle ? hit(row.title) : row.status !== 'done'))
  const taskRows: Result[] = openTasks.map((row) => ({
    id: `work:${row.id}`, scope: row.scope, title: row.title, detail: row.status !== 'done' && row.dueDate ? dueLabel(row.dueDate, today) : WORK_STATUS_LABELS[row.status],
    picture: <View style={{ width: SIZE, alignItems: 'center' }}><WorkStatusIcon status={row.status} theme={theme} size={24} /></View>,
    open: () => router.push({ pathname: '/work/[id]', params: { id: row.id } }),
  }))
  const named = needle && !deep ? undefined : server
  const skillRows: Result[] = [
    ...(named?.skills ?? []).map((row): Result => ({ id: `skill:${row.id}`, scope: row.scope, title: row.name, detail: row.description || 'Skill', picture: symbol('sparkles'), open: () => router.push({ pathname: '/skill-edit', params: { id: row.id } }) })),
    ...[...sharedApps.data ?? [], ...ownApps.data ?? []].filter((row) => hit(row.name)).map((row): Result => ({ id: `app:${row._id}`, scope: row.scope ?? 'personal', title: row.name, detail: row.description || 'Mini-app', picture: symbol('macwindow'), open: () => router.push({ pathname: '/mini-app/[id]', params: { id: row._id } }) })),
    ...(named?.mcpServers ?? []).map((row): Result => ({ id: `mcp:${row.id}`, scope: row.scope, title: row.name, detail: row.description || 'MCP server', picture: symbol('server.rack'), open: () => router.push({ pathname: '/tools', params: { view: 'mcps' } }) })),
  ]
  const automationRows: Result[] = (named?.automations ?? []).map((row) => ({
    id: `automation:${row.id}`, scope: row.scope, title: row.name || 'Automation', detail: row.description || 'Automation', picture: symbol('clock'),
    open: () => router.push({ pathname: '/automations', params: { id: row.id } }),
  }))
  const threadRows: Result[] = []
  const personRows: Result[] = []
  const messageRows: Result[] = []
  if (needle) {
    const listed = new Set(chatRows.map((row) => row.id))
    for (const row of deep ? server?.chats ?? [] : [])
      if (!listed.has(row.id)) chatRows.push({ id: row.id, scope: row.scope, title: row.title, detail: 'Chat', picture: chatPicture(row.id), open: () => openChat(row.id) })
    for (const row of people.data?.items ?? []) {
      if (row.kind !== 'member' || !row.principalId || row.principalId === people.data?.currentPrincipalId || row.principalType === 'agent' || !hit(row.name)) continue
      const principalId = row.principalId
      personRows.push({ id: `person:${row.id}`, scope: 'workspace', title: row.name, detail: 'Person', picture: <MemberAvatar name={row.name} photoUrl={row.photoUrl} size={SIZE} />, open: () => go(async (id) => openRoom(await createDirectMessage(id, { principalIds: [principalId] }))) })
    }
    if (deep) {
      threadRows.push(...text.threads.map(threadRow))
      for (const match of text.messages) messageRows.push({
        id: `message:${match.messageId}`, scope: match.scope, title: snippetText(match.excerpt, query, LINE_BEFORE), detail: `${match.you ? 'You, in' : 'In'} ${match.title || 'New chat'}`,
        picture: match.kind === 'thread' ? agentPicture(match.agentId) : chatPicture(match.conversationId),
        // Your own chats open at a turn, everything else at a message.
        open: () => openChat(match.conversationId, match.kind === 'chat' ? match.turnId : match.messageId),
      })
      const byName = new Set(fileRows.map((row) => row.id))
      for (const file of text.files) if (!byName.has(`file:${file.id}`)) fileRows.push(fileRow(file, snippetText(file.excerpt, query, LINE_BEFORE)))
    }
  } else threadRows.push(...(latest.data ?? []).filter((row) => row.kind === 'thread').map(threadRow))
  const latestRows = (latest.data ?? []).flatMap((row) => (row.kind === 'thread' ? [threadRow(row)] : chatRows.filter((chat) => chat.id === row.conversationId)))
  const starting = !needle && kind === 'all'
  const sections = (starting
    ? [
      { kind: 'agents', label: 'Agents', rows: agentRows.slice(0, 4) },
      { kind: 'threads', label: 'Recent', rows: (latestRows.some((row) => inPlace(row.scope)) ? latestRows : chatRows).filter((row) => inPlace(row.scope)).slice(0, 5) },
      { kind: 'files', label: 'Files', rows: asked ? [] : fileRows.filter((row) => inPlace(row.scope)).slice(0, 3) },
    ]
    : [
      { kind: 'agents', label: 'Agents', rows: agentRows },
      { kind: 'messages', label: 'People', rows: personRows },
      { kind: 'threads', label: 'Threads', rows: threadRows },
      { kind: 'messages', label: 'Chats', rows: chatRows },
      { kind: 'messages', label: 'Messages', rows: messageRows },
      { kind: 'files', label: 'Files', rows: needle && !deep ? [] : fileRows },
      { kind: 'work', label: 'Work', rows: taskRows },
      { kind: 'skills', label: 'Skills and tools', rows: skillRows },
      { kind: 'automations', label: 'Automations', rows: automationRows },
    ])
    .filter((section) => kind === 'all' || section.kind === kind)
    .map((section) => ({ ...section, rows: section.rows.filter((row) => inPlace(row.scope)) }))
    .filter((section) => section.rows.length)
    // A group with all of the typed words in one name comes before those that only match some of them.
    .sort((a, b) => Number(b.rows.some((row) => hit(row.title))) - Number(a.rows.some((row) => hit(row.title))))
  const waiting = [found, latest, work, people, sharedApps, ownApps].some((part) => part.loading) || text.searching
  const settled = query === asked && !waiting && (!shared || sharedAgents !== undefined) && (!own || ownAgents !== undefined)
  const error = found.error ?? work.error ?? (text.failed ? 'Some messages could not be searched.' : undefined)
  const elsewhere = kind !== 'all' ? 'All' : canSwitch && place !== 'both' ? 'Both' : null
  const placeName = (scope: AppMode) => (scope === 'workspace' ? 'Workspace' : 'Personal')

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: top + 4, paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <Field
            key={field.key} defaultValue={field.text}
            symbol="magnifyingglass" placeholder="Search" accessibilityLabel="Search" autoFocus autoCapitalize="none" autoCorrect={false}
            returnKeyType="search" clearButtonMode="while-editing"
            onChangeText={(next) => startTransition(() => { setTyped(next); setOpen(null) })}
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
      <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 }}>
        <Chips options={KINDS} value={kind} onChange={(next) => { setKind(next); setOpen(null) }} />
        {canSwitch ? (
          <NativeSegmented<Place>
            value={place}
            options={[{ value: 'workspace', label: workspaceName }, { value: 'personal', label: 'Personal' }, { value: 'both', label: 'Both' }]}
            onChange={(next) => { hapticSelect(); setPlace(next) }}
          />
        ) : null}
      </View>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom + 24 }}
      >
        {starting && recent.length ? (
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
                onPress={() => { hapticSelect(); setField(({ key }) => ({ key: key + 1, text })); setTyped(text) }}
                style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
              >
                <View style={{ width: SIZE, alignItems: 'center' }}><Image alt="" source="sf:clock.arrow.circlepath" style={{ width: 18, height: 18 }} contentFit="contain" tintColor={theme.muted as string} /></View>
                <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 17 }}>{text}</T>
              </Pressable>
            ))}
          </View>
        ) : null}
        {sections.map(({ label, rows }) => {
          const all = open === label || kind !== 'all'
          return (
            <Animated.View key={label} layout={LIST_GLIDE}>
              <Label>{label}</Label>
              {(all ? rows : rows.slice(0, SHOWN)).map((result) => (
                <Pressable
                  key={result.id}
                  accessibilityRole="button"
                  accessibilityLabel={[result.title, canSwitch && place === 'both' ? placeName(result.scope) : '', result.detail].filter(Boolean).join(', ')}
                  onPress={() => leave(result.open)}
                  style={({ pressed }) => ({ minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 8, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
                >
                  {result.picture}
                  <View style={{ flex: 1, gap: 1 }}>
                    <Marked text={result.title} query={query} size={17} lineHeight={22} color={theme.foreground} />
                    <Marked text={canSwitch && place === 'both' ? `${placeName(result.scope)} · ${result.detail}` : result.detail} query={query} size={14.5} lineHeight={20} color={theme.muted} />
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
        {!sections.length && settled && (!starting || error) ? (
          <View style={{ paddingTop: 70 }}>
            {error
              ? <CreatureEmpty title="Search could not load" detail="Check your connection and try again." shape="cloud" color="#64748b" />
              : <CreatureEmpty title="Nothing found" detail={elsewhere ? `Try a shorter word, or look in ${elsewhere}.` : 'Try a shorter word.'} shape="circle" color="#14b8a6" />}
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
