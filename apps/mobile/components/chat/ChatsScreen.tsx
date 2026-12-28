import React, { useEffect, useMemo, useState } from 'react'
import { Alert, FlatList, ScrollView, View } from 'react-native'
import { Stack, useRouter, type Href } from 'expo-router'
import { useTheme } from '../../hooks/useTheme'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useMode } from '../../contexts/ModeContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { SIDEBAR_WIDTH } from '../../hooks/useContentWidth'
import { useChatRows } from '../../hooks/useConversationRows'
import type { ConversationPreview } from '../../hooks/usePreviews'
import { previewLine } from '../../lib/conversationOrder'
import { hapticSelect } from '../../lib/haptics'
import { newChatRoute } from '../../lib/newChatRoute'
import { setTabUnread } from '../../lib/tabUnread'
import { setPersonalChatRead } from '../../services/chatStorage'
import { updateRoomParticipantState } from '../../services/collaborationService'
import { archiveConversation, deleteConversation, renameConversation } from '../../services/conversationActionsService'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { TabToolbar } from '../navigation/nativeHeader'
import { AgentAvatar, type AgentAvatarIdentity } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { SIDEBAR_BAR_SPACE, type SidebarList } from '../shell/sidebarList'
import type { SidebarChat } from '../shell/SidebarView'
import { SkeletonRows } from '../ui/Skeleton'
import { SwipeRow, type SwipeAction } from '../ui/SwipeRow'
import { ConversationRow, FaceCluster, ROW_AVATAR, SymbolAvatar } from './ConversationRow'
import { MessageSheet, type SheetAction } from './MessageSheet'
import { RoomConfirmDialog, type RoomConfirmation } from './RoomSheets'

/** Chats tab: people, channels and your own chats in one list, the most recent first. The iPad sidebar shows the same list. */
export function ChatsScreen({ sidebar }: { sidebar?: SidebarList } = {}): React.ReactElement {
  const inset = sidebar ? 'never' : 'automatic'
  const { theme, isDark } = useTheme()
  const background = sidebar ? theme.sidebarSurface : theme.background
  const router = useRouter()
  const { activeWorkspaceId } = useWorkspace()
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)
  // Rows hidden right away after archive/delete, before the list subscription catches up.
  const [hidden, setHidden] = useState<string[]>([])
  const [heldId, setHeldId] = useState<string | null>(null)
  // Workspace mode: people, channels and workspace chats. Personal mode: your personal chats.
  const { mode } = useMode()
  const { rows, listed, loading, error, pinned, toggle } = useChatRows(activeWorkspaceId, mode, hidden)
  const { agents } = useAgentDirectory(activeWorkspaceId)
  const agentsById = useMemo(() => new Map((agents ?? []).map((agent) => [agent.principalId, agent])), [agents])

  // Forget a hidden id once the server list drops it, so a chat that is later
  // unarchived shows up again without leaving the screen.
  const listedIds = listed.map((chat) => chat.id).join(',')
  useEffect(() => {
    const present = new Set(listedIds.split(','))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Prune optimistic hides as the live list catches up.
    setHidden((ids) => (ids.some((id) => !present.has(id)) ? ids.filter((id) => present.has(id)) : ids))
  }, [listedIds])
  const waiting = rows.filter((row) => row.unread).length
  useEffect(() => setTabUnread('chats', waiting), [waiting])

  const open = (chat: SidebarChat) => {
    hapticSelect()
    const href = (chat.kind === 'personal' ? `/chat/${chat.id}` : `/${chat.kind}/${chat.id}`) as Href
    if (sidebar) sidebar.show(href)
    else router.push(href)
  }
  const newChat = () => router.push(newChatRoute() as never)
  const newMessage = () => router.push('/new-message')
  const newChannel = () => router.push('/new-channel')
  const fail = (title: string, id?: string) => (reason: unknown) => {
    if (id) setHidden((ids) => ids.filter((value) => value !== id))
    Alert.alert(title, reason instanceof Error ? reason.message : 'Try again in a moment.')
  }
  const hide = (id: string) => setHidden((ids) => [...ids, id])
  const archive = (chat: SidebarChat) => {
    hide(chat.id)
    void archiveConversation(chat.id).catch(fail('Could not archive the chat', chat.id))
  }
  const rename = (chat: SidebarChat) =>
    Alert.prompt('Rename chat', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Save',
        onPress: (value?: string) => {
          const title = value?.trim()
          if (title && title !== chat.title)
            void renameConversation(chat.id, title).catch(fail('Could not rename the chat'))
        },
      },
    ], 'plain-text', chat.title)
  const remove = (chat: SidebarChat) =>
    setConfirmation({
      title: `Delete “${chat.title || 'this chat'}”?`,
      message: 'This can’t be undone.',
      label: 'Delete chat',
      destructive: true,
      run: () => {
        hide(chat.id)
        void deleteConversation(chat.id).catch(fail('Could not delete the chat', chat.id))
      },
    })
  // Swipe left: Archive at the edge (a full swipe archives), then Delete for your own chats.
  const swipeActions = (chat: SidebarChat): SwipeAction[] => [
    { label: 'Archive', icon: 'archivebox.fill', onPress: () => archive(chat) },
    ...(chat.kind === 'personal' ? [{ label: 'Delete', icon: 'trash.fill', destructive: true, onPress: () => remove(chat) }] : []),
  ]
  const held = rows.find((row) => row.id === heldId)?.chat
  const heldActions = (chat: SidebarChat): SheetAction[][] => {
    const own = chat.kind === 'personal'
    return [
      [
        { label: pinned.has(chat.id) ? 'Unpin' : 'Pin to top', icon: pinned.has(chat.id) ? 'pin.slash' : 'pin', onPress: () => toggle(chat.id) },
        {
          label: 'Mark as unread', icon: 'envelope.badge',
          onPress: () => void (own ? setPersonalChatRead(chat.id, true) : updateRoomParticipantState(chat.id, { markUnread: true }))
            .catch(fail('Could not mark it as unread')),
        },
        ...(own ? [] : [{
          label: 'Turn off notifications', icon: 'bell.slash',
          onPress: () => void updateRoomParticipantState(chat.id, { notificationLevel: 'muted' }).catch(fail('Could not turn off notifications')),
        }]),
      ],
      [
        // An alert can only open once this sheet has left.
        ...(own ? [{ label: 'Rename', icon: 'pencil', onPress: () => { setTimeout(() => rename(chat), 350) } }] : []),
        { label: 'Archive', icon: 'archivebox', onPress: () => archive(chat) },
        ...(own ? [{ label: 'Delete', icon: 'trash', destructive: true, onPress: () => { setTimeout(() => remove(chat), 350) } }] : []),
      ],
    ]
  }

  return (
    <>
      {sidebar ? null : <TabToolbar>
        {mode === 'workspace' ? (
          <Stack.Toolbar.Menu icon="plus" accessibilityLabel="New">
            <Stack.Toolbar.MenuAction icon="bubble.left" onPress={newChat}>
              New chat
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="person" onPress={newMessage}>
              New message
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="number" onPress={newChannel}>
              New channel
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        ) : <Stack.Toolbar.Button icon="plus" accessibilityLabel="New chat" onPress={newChat} />}
      </TabToolbar>}
      {!rows.length ? (
        <ScrollView contentInsetAdjustmentBehavior={inset} style={{ backgroundColor: background }}>
          {loading ? <View style={{ paddingHorizontal: 18, paddingTop: 18 }}><SkeletonRows rows={8} /></View> : (
            <View style={{ alignItems: 'center', gap: 8, paddingTop: sidebar ? 120 : 170, paddingHorizontal: sidebar ? 24 : 40 }}>
              <T style={{ color: theme.foreground, fontSize: 24, fontFamily: 'GeistMedium', letterSpacing: -0.5 }}>{error ? 'Chats could not load' : 'No chats yet'}</T>
              <T style={{ color: theme.muted, fontSize: 16, lineHeight: 23, textAlign: 'center' }}>
                {error ? 'Check your connection. They show up here once you are back online.' : mode === 'workspace' ? 'Tap + to message someone or start a chat.' : 'Tap + to start one.'}
              </T>
            </View>
          )}
        </ScrollView>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.id}
          contentInsetAdjustmentBehavior={inset}
          style={{ backgroundColor: background }}
          contentContainerStyle={{ paddingBottom: sidebar ? SIDEBAR_BAR_SPACE : 32 }}
          initialNumToRender={12}
          renderItem={({ item }) => (
            <SwipeRow trailing={swipeActions(item.chat)} width={sidebar ? SIDEBAR_WIDTH : undefined}>
              <ConversationRow
                avatar={<ChatAvatar chat={item.chat} preview={item.preview} agents={agentsById} dark={isDark} />}
                title={item.title}
                line={item.preview?.working ? 'Working' : item.preview ? previewLine(item.preview, item.chat.kind === 'channel') : ''}
                at={item.at || undefined}
                live={item.preview?.working}
                unread={item.unread}
                pinned={pinned.has(item.id)}
                selected={sidebar?.openId === item.id}
                onPress={() => open(item.chat)}
                onHold={() => { hapticSelect(); setHeldId(item.id) }}
              />
            </SwipeRow>
          )}
        />
      )}
      <MessageSheet visible={Boolean(held)} title={held?.title || 'Chat'} onClose={() => setHeldId(null)} groups={held ? heldActions(held) : []} />
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </>
  )
}

/** Who a chat is with: a face, two or three of them, or a symbol for a channel or your own chat. */
export function ChatAvatar({ chat, preview, agents, dark, size = ROW_AVATAR }: {
  chat: SidebarChat
  preview?: ConversationPreview
  agents: ReadonlyMap<string, AgentAvatarIdentity>
  dark: boolean
  size?: number
}) {
  const { theme } = useTheme()
  if (chat.kind !== 'dm') return <SymbolAvatar symbol={chat.kind === 'channel' ? 'number' : 'bubble.left'} size={size} />
  const face = (principalId: string, name: string, photoUrl: string | undefined, size: number) => {
    const agent = agents.get(principalId)
    return agent ? <AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={size} /> : <MemberAvatar name={name} photoUrl={photoUrl} size={size} />
  }
  const others = preview?.others ?? []
  // Two faces in a small circle can't be told apart, so small rows show the first.
  if (others.length < 2 || size < 30) return face(others[0]?.principalId ?? '', others[0]?.name || chat.title, others[0]?.photoUrl, size)
  return <FaceCluster faces={others.map((person) => face(person.principalId, person.name, person.photoUrl, size / 2))} size={size} />
}
