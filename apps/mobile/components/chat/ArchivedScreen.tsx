import React, { useCallback, useState } from 'react'
import { Alert } from 'react-native'
import { Stack, useFocusEffect, useRouter } from 'expo-router'
import {
  Button,
  ContextMenu,
  HStack,
  Host,
  Image as Symbol,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { AppForm, RowArrow, Section } from '../ui/AppForm'
import { disabled, font, foregroundStyle, frame, lineLimit } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'
import { useAppSession } from '../../contexts/AppSessionContext'
import type { ChatMeta } from '../../services/chatTypes'
import { loadArchivedChats } from '../../services/chatStorage'
import { deleteConversation, unarchiveConversation } from '../../services/conversationActionsService'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { restoreAgent } from '../../services/agentsService'
import { archiveAgentThread } from '../../services/agentThreadService'
import { api } from '../../services/convexClient'
import { FeatureGate } from '../ui/FeatureGate'
import { RoomConfirmDialog, type RoomConfirmation } from './RoomSheets'
import { FormSkeletonSection } from '../ui/FormSkeleton'

const secondary = foregroundStyle({ type: 'hierarchical', style: 'secondary' })

function archivedOn(chat: ChatMeta) {
  return chat.archivedAt
    ? `Archived ${new Date(chat.archivedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
    : 'Archived'
}

/**
 * Archived conversations as a native list with the system search bar. Touch
 * and hold a chat to unarchive or delete it.
 */
export function ArchivedScreen(): React.ReactElement {
  const { isDark } = useTheme()
  const router = useRouter()
  const { capabilities, isFeatureEnabled } = useAppSession()
  const [chats, setChats] = useState<ChatMeta[] | null>(null)
  const [query, setQuery] = useState('')
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)

  useFocusEffect(
    useCallback(() => {
      let active = true
      loadArchivedChats()
        .then((items) => { if (active) setChats(items) })
        .catch(() => { if (active) setChats((current) => current ?? []) })
      return () => { active = false }
    }, []),
  )

  const drop = (id: string) => setChats((current) => current?.filter((chat) => chat.id !== id) ?? null)
  const unarchive = (chat: ChatMeta) => {
    drop(chat.id)
    void unarchiveConversation(chat.id).catch((error) => {
      setChats((current) => (current ? [chat, ...current] : [chat]))
      Alert.alert('Could not unarchive the chat', error instanceof Error ? error.message : 'Try again in a moment.')
    })
  }
  const remove = (chat: ChatMeta) =>
    setConfirmation({
      title: `Delete “${chat.title || 'this chat'}”?`,
      message: 'This can’t be undone.',
      label: 'Delete chat',
      destructive: true,
      run: () => {
        drop(chat.id)
        void deleteConversation(chat.id).catch((error) => {
          setChats((current) => (current ? [chat, ...current] : [chat]))
          Alert.alert('Could not delete the chat', error instanceof Error ? error.message : 'Try again in a moment.')
        })
      },
    })

  const ready = useNativeDataReady()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const scope = ready && workspaceId && isFeatureEnabled('agents') ? { workspaceId } : null
  const directory = useLiveResource(api.agents.directory.list, scope ? { ...scope, includeArchived: true } : null)
  const agentThreads = useLiveResource(api.agents.threads.archived, scope)
  const [busyId, setBusyId] = useState<string | null>(null)
  const bringBack = (id: string, action: () => Promise<unknown>) => {
    if (busyId) return
    setBusyId(id)
    void action()
      .catch((error) => Alert.alert('Could not bring it back', error instanceof Error ? error.message : 'Try again in a moment.'))
      .finally(() => setBusyId(null))
  }

  if (!capabilities.chat) return <FeatureGate title="Chat is turned off" />

  const needle = query.trim().toLowerCase()
  const matches = (...words: (string | undefined)[]) => !needle || words.some((word) => word?.toLowerCase().includes(needle))
  const agents = (directory.data?.agents ?? []).filter((agent) => agent.archivedAt && agent.canEdit && matches(agent.name))
  // An archived agent brings its threads back with it.
  const threads = (agentThreads.data ?? []).filter((thread) => !thread.agentArchived && matches(thread.title, thread.agentName))
  const loading = chats === null || directory.loading || agentThreads.loading
  const total = (chats?.length ?? 0) + (directory.data?.agents.filter((agent) => agent.archivedAt).length ?? 0) + (agentThreads.data?.length ?? 0)
  const visible = (chats ?? []).filter((chat) => !needle || chat.title.toLowerCase().includes(needle))
  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: !total ? undefined : {
            placeholder: 'Search archived',
            hideWhenScrolling: true,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(''),
          },
        }}
      />
      {!loading && !visible.length && !agents.length && !threads.length ? (
        <CreatureEmpty
          title={needle ? 'No matches' : 'Nothing archived'}
          detail={needle ? 'Try a different search.' : 'Agents and chats you archive show up here. You can bring them back any time.'}
          shape="cloud"
          color="#2563eb"
        />
      ) : (
        <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
          <AppForm>
            {loading ? <FormSkeletonSection rows={6} /> : null}
            {agents.length ? (
              <Section title="Agents" footer={<Text>An agent comes back with everything it knew.</Text>}>
                {agents.map((agent) => (
                  <HStack key={agent.id} spacing={12}>
                    <Text modifiers={[lineLimit(1)]}>{agent.name}</Text>
                    <Spacer />
                    <Button label={busyId === agent.id ? 'Bringing back…' : 'Bring back'} modifiers={[disabled(busyId !== null)]} onPress={() => bringBack(agent.id, () => restoreAgent(workspaceId!, agent.id))} />
                  </HStack>
                ))}
              </Section>
            ) : null}
            {threads.length ? (
              <Section title="Agent threads">
                {threads.map((thread) => (
                  <HStack key={thread.conversationId} spacing={12}>
                    <VStack alignment="leading" spacing={2}>
                      <Text modifiers={[lineLimit(1)]}>{thread.title || 'Untitled thread'}</Text>
                      <Text modifiers={[secondary, font({ family: 'Geist-Regular', size: 13 })]}>{thread.agentName}</Text>
                    </VStack>
                    <Spacer />
                    <Button label={busyId === thread.conversationId ? 'Bringing back…' : 'Bring back'} modifiers={[disabled(busyId !== null)]} onPress={() => bringBack(thread.conversationId, () => archiveAgentThread(workspaceId!, thread.agentId, thread.conversationId, false))} />
                  </HStack>
                ))}
              </Section>
            ) : null}
            {visible.length ? <Section title={agents.length || threads.length ? 'Chats' : undefined} footer={chats === null ? undefined : <Text>Touch and hold a chat to unarchive it.</Text>}>
              {visible.map((chat) => {
                const kind = chat.conversationType && chat.conversationType !== 'personal' ? chat.conversationType : null
                return (
                  <ContextMenu key={chat.id}>
                    <ContextMenu.Items>
                      <Button label="Unarchive" systemImage="tray.and.arrow.up" onPress={() => unarchive(chat)} />
                      {/* Channels and DMs are shared rooms; only personal chats can be deleted here. */}
                      {kind ? null : <Button label="Delete" systemImage="trash" role="destructive" onPress={() => remove(chat)} />}
                    </ContextMenu.Items>
                    <ContextMenu.Trigger>
                      <Button onPress={() => router.push((kind ? `/${kind}/${chat.id}` : `/chat/${chat.id}`) as never)}>
                        <HStack spacing={12}>
                          <Symbol
                            systemName={kind === 'channel' ? 'number' : kind === 'dm' ? 'person.2' : 'bubble.left'}
                            size={17}
                            modifiers={[frame({ width: 26 }), secondary]}
                          />
                          <VStack alignment="leading" spacing={2}>
                            <Text modifiers={[lineLimit(1)]}>{chat.title || 'Chat'}</Text>
                            <Text modifiers={[secondary, font({ family: 'Geist-Regular', size: 13 })]}>
                              {kind ? `${kind === 'dm' ? 'Direct message' : 'Channel'} · ${archivedOn(chat)}` : archivedOn(chat)}
                            </Text>
                          </VStack>
                          <Spacer />
                          <RowArrow />
                        </HStack>
                      </Button>
                    </ContextMenu.Trigger>
                  </ContextMenu>
                )
              })}
            </Section> : null}
          </AppForm>
        </Host>
      )}
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </>
  )
}
