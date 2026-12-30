/** About a conversation with people: who is in it, what was shared and pinned there, and whether it may notify you. */
import React, { useState } from 'react'
import { ActivityIndicator, Alert, ScrollView, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { api, type Id } from '../../services/convexClient'
import { removeRoomParticipant, setMessageSaved, setRoomPinned, updateRoomParticipantState } from '../../services/collaborationService'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { MemberAvatar, OnlineMark } from '../identity/IdentityAvatar'
import { AgentAvatar } from '../shell/AgentAvatar'
import { AssignedWork } from '../agents/AssignedWork'
import { T } from '../shell/primitives'
import { FeatureGate } from '../ui/FeatureGate'
import { Group, GroupRow } from '../ui/Grouped'
import { FaceCluster, SymbolAvatar } from './ConversationRow'
import { HoldMenu } from '../motion/HoldMenu'
import { SwipeRow } from '../ui/SwipeRow'
import { useContentWidth } from '../../hooks/useContentWidth'

type Member = { principalId: string; displayName: string; photoUrl?: string; principalType: string }

export function RoomPage({ conversationId, channel, title, section }: { conversationId: string; channel: boolean; title: string; section?: string }) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const ready = useNativeDataReady()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const room = useLiveResource(api.collaboration.rooms.state, ready && workspaceId ? { workspaceId, conversationId: conversationId as Id<'conversations'> } : null)
  const { agents } = useAgentDirectory(ready ? workspaceId : null)
  if (room.data === null || room.error) return <FeatureGate title="Conversation unavailable" description="You no longer have access to this conversation." />
  if (!room.data || !workspaceId) {
    return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme.background }}><ActivityIndicator color={theme.muted as string} /></View>
  }
  if (section === 'files') return <SharedFiles workspaceId={workspaceId} conversationId={conversationId} />
  if (section === 'assignments') return <Assignments workspaceId={workspaceId} conversationId={conversationId} />
  if (section === 'pinned' || section === 'saved') {
    return <ListedMessages workspaceId={workspaceId} conversationId={conversationId} channel={channel} kind={section}
      names={new Map(room.data.participants.map((person) => [person.principalId, person.displayName]))} />
  }

  const people = room.data.participants.filter((person) => person.status === 'active')
  const me = people.find((person) => person.principalId === room.data?.currentPrincipalId)
  const others = people.filter((person) => person !== me)
  const online = new Set(room.data.presence.filter((row) => row.status === 'online').map((row) => row.principalId))
  const agentOf = (id: string) => agents?.find((agent) => agent.principalId === id)
  const face = (person: Member, size: number) => {
    const agent = agentOf(person.principalId)
    return agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={size} /> : <OnlineMark online={person !== me && online.has(person.principalId)} size={size}><MemberAvatar name={person.displayName} photoUrl={person.photoUrl} size={size} /></OnlineMark>
  }
  const one = !channel && others.length === 1 ? others[0]! : null
  const canManage = channel || people.length > 2 || me?.role === 'moderator'
  const name = channel ? `#${title.replace(/^#/, '')}` : one ? one.displayName : title || others.map((person) => person.displayName).join(', ')
  const run = async (action: () => Promise<unknown>, failed: string, leave = false) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      if (leave) router.dismissTo('/(tabs)/chats')
    } catch (reason) {
      Alert.alert(failed, errorText(reason, 'Try again in a moment.'))
    } finally {
      setBusy(false)
    }
  }
  const openSection = (next: string) => router.push({ pathname: '/room/[id]', params: { id: conversationId, type: channel ? 'channel' : 'dm', title, section: next } })
  const confirm = (question: string, detail: string, label: string, onPress: () => void) =>
    Alert.alert(question, detail, [{ text: 'Cancel', style: 'cancel' }, { text: label, style: 'destructive', onPress }])

  return (
    <>
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>
        <View style={{ alignItems: 'center', gap: 14, paddingBottom: 4 }}>
          {channel ? <SymbolAvatar symbol="number" size={92} /> : one ? face(one, 104) : (
            <View style={{ width: 92, height: 92, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ transform: [{ scale: 2 }] }}><FaceCluster faces={others.map((person) => <React.Fragment key={person.principalId}>{face(person, 23)}</React.Fragment>)} /></View>
            </View>
          )}
          <T accessibilityRole="header" numberOfLines={2} style={{ color: theme.foreground, fontSize: 24, lineHeight: 30, fontFamily: 'GeistSemibold', letterSpacing: -0.5, textAlign: 'center' }}>{name}</T>
          {one && online.has(one.principalId) ? <T style={{ color: theme.muted, fontSize: 15, lineHeight: 20, marginTop: -8 }}>Online</T> : null}
        </View>
        {one ? null : (
          <Group inset={58} label={`${people.length} ${people.length === 1 ? 'member' : 'members'}`}>
            {people.map((person) => (
              <GroupRow
                key={person.principalId}
                picture={face(person, 28)}
                title={person === me ? `${person.displayName} (you)` : person.displayName}
                value={person !== me && online.has(person.principalId) ? 'Online' : person.role === 'moderator' ? 'Moderator' : agentOf(person.principalId) ? 'Agent' : undefined}
                onPress={person === me ? undefined : agentOf(person.principalId)
                  ? () => router.push({ pathname: '/agent/[id]', params: { id: agentOf(person.principalId)!.id } })
                  : canManage ? () => confirm(`Remove ${person.displayName}?`, `They stop seeing ${name}.`, 'Remove', () => void run(() => removeRoomParticipant(conversationId, person.principalId), 'Could not remove them')) : undefined}
              />
            ))}
            {canManage ? (
              <GroupRow
                picture={<View style={{ width: 28, alignItems: 'center' }}><T style={{ color: theme.foreground, fontSize: 22, lineHeight: 26 }}>+</T></View>}
                title="Add someone"
                chevron={false}
                onPress={() => router.push({ pathname: '/new-message', params: { add: conversationId, type: channel ? 'channel' : 'dm', exclude: people.map((person) => person.principalId).join(','), ...(room.data?.channel?.scope === 'personal' ? { agents: '1' } : {}) } })}
              />
            ) : null}
          </Group>
        )}
        <Group>
          <GroupRow symbol="magnifyingglass" title="Search" onPress={() => router.dismissTo({ pathname: channel ? '/channel/[id]' : '/dm/[id]', params: { id: conversationId, search: String(Date.now()) } })} />
          <GroupRow symbol="folder" title="Files" onPress={() => openSection('files')} />
          {people.some((person) => person.principalType === 'agent') ? <GroupRow symbol="arrow.triangle.branch" title="Assignments" onPress={() => openSection('assignments')} /> : null}
          <GroupRow symbol="pin" title="Pinned messages" value={String(room.data.pins.length || '')} onPress={() => openSection('pinned')} />
          <GroupRow symbol="bookmark" title="Saved messages" value={String(room.data.saved.length || '')} onPress={() => openSection('saved')} />
        </Group>
        {me ? (
          <Group>
            <GroupRow symbol="bell" title="Notifications" on={me.notificationLevel !== 'muted'}
              onToggle={(on) => void run(() => updateRoomParticipantState(conversationId, { notificationLevel: on ? 'all' : 'muted' }), 'Could not change notifications')} />
          </Group>
        ) : null}
        {me && !one ? (
          <Group inset={16}>
            <GroupRow title={channel ? 'Leave channel' : 'Leave chat'} destructive disabled={busy}
              onPress={() => confirm(`Leave ${name}?`, 'You stop getting its messages.', 'Leave', () => void run(() => removeRoomParticipant(conversationId, me.principalId), 'Could not leave', true))} />
          </Group>
        ) : null}
      </ScrollView>
    </>
  )
}

/** `fill` centers an empty page; a short list is only as tall as it is, so it stays under the bar. */
function Page({ title, fill, children }: { title: string; fill: boolean; children: React.ReactNode }) {
  const { theme } = useTheme()
  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: fill ? 1 : 0, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60 }}>{children}</ScrollView>
    </>
  )
}

/** What the agents here picked up, and how each piece is going. */
function Assignments({ workspaceId, conversationId }: { workspaceId: string; conversationId: string }) {
  const { theme } = useTheme()
  const work = useLiveResource(api.collaboration.agentAssignments.forConversation, { workspaceId, conversationId })
  return (
    <Page title="Assignments" fill={!work.data?.assignments.length}>
      {work.data?.assignments.length ? <AssignedWork assignments={work.data.assignments} />
        : work.loading ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} />
          : <CreatureEmpty title={work.error ? 'Can’t show assignments' : 'Nothing handed off'} detail={work.error ? 'Check your connection and try again.' : 'Work agents pick up here shows up on this page.'} shape="squircle" color="#2563eb" />}
    </Page>
  )
}

function SharedFiles({ workspaceId, conversationId }: { workspaceId: string; conversationId: string }) {
  const { theme } = useTheme()
  const router = useRouter()
  const files = useLiveResource(api.files.browse.forConversation, { workspaceId, conversationId })
  return (
    <Page title="Files" fill={!files.data?.length}>
      {files.data?.length ? (
        <Group>
          {files.data.map((file) => (
            <GroupRow key={file._id} symbol={file.kind === 'note' ? 'doc.text' : 'doc'} title={file.name}
              onPress={() => router.push((file.kind === 'note' ? `/note/${file._id}` : `/file/${file._id}`) as never)} />
          ))}
        </Group>
      ) : files.loading ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} />
        : <CreatureEmpty title="Nothing here yet" detail="Files made in this chat show up here." shape="squircle" color="#2563eb" />}
    </Page>
  )
}

function ListedMessages({ workspaceId, conversationId, channel, kind, names }: { workspaceId: string; conversationId: string; channel: boolean; kind: 'pinned' | 'saved'; names: ReadonlyMap<string, string> }) {
  const { theme } = useTheme()
  const router = useRouter()
  const width = useContentWidth() - 32
  const removal = kind === 'pinned' ? { label: 'Unpin', symbol: 'pin.slash' } : { label: 'Remove', symbol: 'bookmark.slash' }
  const show = (id: string) => router.dismissTo({ pathname: channel ? '/channel/[id]' : '/dm/[id]', params: { id: conversationId, message: id } })
  const { pinnedMessages, savedMessages } = api.collaboration.rooms
  const messages = useLiveResource(kind === 'pinned' ? pinnedMessages : savedMessages, { workspaceId, conversationId: conversationId as Id<'conversations'> })
  const remove = (id: string) => void (kind === 'pinned' ? setRoomPinned : setMessageSaved)(conversationId, id, false)
    .catch((reason: unknown) => Alert.alert('Could not remove it', errorText(reason, 'Try again in a moment.')))
  return (
    <Page title={kind === 'pinned' ? 'Pinned messages' : 'Saved messages'} fill={!messages.data?.length}>
      {messages.data?.length ? (
        <Group inset={16}>
          {messages.data.map((message) => (
            <SwipeRow key={message.messageId} width={width} background={theme.surfaceSubtle as string} trailing={[{ label: removal.label, icon: `${removal.symbol}.fill`, removes: true, onPress: () => remove(message.messageId) }]}>
              <HoldMenu
                background={theme.surfaceSubtle as string}
                groups={() => [[
                  { label: 'Show in chat', icon: 'bubble.left', onPress: () => show(message.messageId) },
                  { label: removal.label, icon: removal.symbol, onPress: () => remove(message.messageId) },
                ]]}
              >
                <GroupRow title={message.preview || 'Attachment'} detail={names.get(message.authorPrincipalId ?? '') ?? 'Member'} onPress={() => show(message.messageId)} />
              </HoldMenu>
            </SwipeRow>
          ))}
        </Group>
      ) : messages.loading ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} /> : (
        <CreatureEmpty title={kind === 'pinned' ? 'Nothing pinned' : 'Nothing saved'} detail={`Hold a message and choose ${kind === 'pinned' ? 'Pin' : 'Save'} to keep it here.`} shape="droplet" color="#7c3aed" />
      )}
    </Page>
  )
}
