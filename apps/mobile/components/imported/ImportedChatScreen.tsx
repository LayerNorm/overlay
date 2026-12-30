import React, { useState } from 'react'
import { ActivityIndicator, Alert, FlatList, View } from 'react-native'
import { usePaginatedQuery } from 'convex/react'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { IMPORTED_CHAT_SOURCE_NAMES } from '@overlay/desktop-bridge/imported-chats'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { agentBubbleColors } from '../../lib/agentBubbleColors'
import { errorText } from '../../lib/errorText'
import { api, mutateConvex } from '../../services/convexClient'
import { useOpenPlans } from '../billing/AppStorePlans'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { T } from '../shell/primitives'
import { confirmRemoval } from '../ui/SettingsPage'
import { TranscriptSkeleton } from '../ui/Skeleton'
import { ImportedMessageRow } from './ImportedMessageRow'

const PAGE = 50

/** `/imported/<id>`: a chat from another AI app, to read, and to continue here with your own agent. */
export function ImportedChatScreen() {
  const { id: chatId } = useLocalSearchParams<{ id: string }>()
  const { theme, isDark: dark } = useTheme()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const openPlans = useOpenPlans()
  const { activeWorkspace } = useWorkspace()
  const workspaceId = useLiveWorkspaceId()
  const chat = useLiveResource(api.chat.importedChats.get, workspaceId ? { workspaceId, chatId } : null)
  const cloudAllowed = useLiveResource(api.agents.threadMoves.cloudAllowed, workspaceId ? { workspaceId } : null)
  const { results, status, loadMore } = usePaginatedQuery(api.chat.importedChats.messages, workspaceId ? { workspaceId, chatId } : 'skip', { initialNumItems: PAGE })
  const [starting, setStarting] = useState(false)
  const [removed, setRemoved] = useState(false)
  const mine = agentBubbleColors({}, dark)

  if (chat.error || chat.data === null || chat.data?.listed === false) {
    if (removed) return <View style={{ flex: 1, backgroundColor: theme.background }} />
    return <CreatureEmpty title="Chat not found" detail="It was removed, or it belongs to someone else." shape="cloud" color="#94a3b8" action="Back" onAction={() => router.back()} />
  }
  if (!chat.data || !workspaceId || status === 'LoadingFirstPage') return <View style={{ flex: 1, backgroundColor: theme.background }}><TranscriptSkeleton /></View>
  const { source, title } = chat.data
  const name = IMPORTED_CHAT_SOURCE_NAMES[source]

  const start = async () => {
    if (cloudAllowed.data === false) {
      Alert.alert('Continue with a plan', 'A plan lets your agent carry on with this chat in the cloud. On the free plan, continue it in Overlay on your computer.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'See plans', onPress: () => openPlans(workspaceId, activeWorkspace?.name) },
      ])
      return
    }
    setStarting(true)
    try {
      // Their own agent is made on the first visit to Agents, which may not have happened yet.
      await mutateConvex(api.agents.directory.ensureChiefs, { workspaceId, includePersonal: true })
      const { conversationId } = await mutateConvex(api.chat.importedChats.continueInCloud, { workspaceId, chatId })
      router.replace({ pathname: '/dm/[id]', params: { id: conversationId } })
    } catch (reason) {
      Alert.alert('Could not continue this chat', errorText(reason, 'Check your connection and try again.'))
      setStarting(false)
    }
  }
  const remove = () => confirmRemoval({
    title: 'Remove this chat?', detail: `Overlay’s copy is deleted. The original stays in ${name}, and threads you continued stay too.`, action: 'Remove', failed: 'Not removed',
    run: async () => {
      setRemoved(true)
      try {
        await mutateConvex(api.chat.importedChats.remove, { workspaceId, chatId })
      } catch (reason) {
        setRemoved(false)
        throw reason
      }
      router.back()
    },
  })

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Chat options">
          <Stack.Toolbar.MenuAction icon="trash" destructive onPress={remove}>Remove</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <FlatList
        data={results}
        keyExtractor={message => message.id}
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 20, gap: 14 }}
        onEndReachedThreshold={1}
        onEndReached={() => { if (status === 'CanLoadMore') loadMore(PAGE) }}
        ListFooterComponent={status === 'LoadingMore' ? <ActivityIndicator style={{ paddingVertical: 16 }} color={theme.muted as string} /> : null}
        renderItem={({ item, index }) => <ImportedMessageRow message={item} mine={mine} source={item.role === 'assistant' && results[index - 1]?.role !== 'assistant' ? source : undefined} theme={theme} dark={dark} />}
      />
      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: Math.max(16, insets.bottom), gap: 10 }}>
        <PillButton label="Continue in Overlay" busy={starting} disabled={cloudAllowed.loading} onPress={() => void start()} />
        <T style={{ color: theme.muted, fontSize: 13.5, lineHeight: 19, textAlign: 'center' }}>{`From ${name}. Only you can see it.`}</T>
      </View>
    </View>
  )
}
