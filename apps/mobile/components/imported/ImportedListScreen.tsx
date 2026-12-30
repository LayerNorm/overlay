import React, { useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, SectionList, View } from 'react-native'
import { usePaginatedQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { IMPORTED_CHAT_SOURCES, IMPORTED_CHAT_SOURCE_NAMES, type ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'
import { chatDay, chatMonth } from '../../../../src/shared/chat-import/apps'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { api } from '../../services/convexClient'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { T } from '../shell/primitives'
import { Chips } from '../ui/Chips'
import { Hint } from '../ui/Grouped'
import { SkeletonRows } from '../ui/Skeleton'
import { ImportedAppLogo } from './ImportedAppLogo'

type Chat = FunctionReturnType<typeof api.chat.importedChats.search>[number]
const PAGE = 50

function byMonth(chats: readonly Chat[]): { title: string; data: Chat[] }[] {
  const months: { title: string; data: Chat[] }[] = []
  for (const chat of chats) {
    const title = chatMonth(chat.updatedAt)
    if (months.at(-1)?.title === title) months.at(-1)!.data.push(chat)
    else months.push({ title, data: [chat] })
  }
  return months
}

/** `/imported`: the chats brought in from other AI apps, last used first. `?from=claude` starts with one app. */
export function ImportedListScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>()
  const { theme } = useTheme()
  const router = useRouter()
  const workspaceId = useLiveWorkspaceId()
  const [source, setSource] = useState<ImportedChatSource | 'all'>(IMPORTED_CHAT_SOURCES.find(name => name === from) ?? 'all')
  const [typed, setTyped] = useState('')
  const words = useDebouncedValue(typed.trim(), 250)
  const overview = useLiveResource(api.chat.importedChats.overview, workspaceId ? { workspaceId } : null)
  const only = source === 'all' ? {} : { source }
  const list = usePaginatedQuery(api.chat.importedChats.list, workspaceId ? { workspaceId, ...only } : 'skip', { initialNumItems: PAGE })
  const found = useLiveResource(api.chat.importedChats.search, workspaceId && words ? { workspaceId, query: words, ...only } : null)
  const loading = words ? found.loading : list.status === 'LoadingFirstPage'
  const chats = words ? found.data : list.results
  const sections = useMemo(() => byMonth(chats ?? []), [chats])
  const apps = IMPORTED_CHAT_SOURCES.filter(name => name === source || overview.data?.sources.some(entry => entry.source === name))
  const none = overview.data !== undefined && !overview.data?.sources.length && !list.results.length

  return (
    <>
      <Stack.Screen options={{ headerSearchBarOptions: none ? undefined : { placeholder: 'Search imported chats', hideWhenScrolling: false, onChangeText: event => setTyped(event.nativeEvent.text), onCancelButtonPress: () => setTyped('') } }} />
      {none && !loading ? (
        <CreatureEmpty title="No imported chats" detail="Bring in your chats from ChatGPT, Claude or Gemini." shape="cloud" color="#2563eb" action="Bring in chats" onAction={() => router.push('/import-chats')} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={chat => chat.chatId}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          style={{ flex: 1, backgroundColor: theme.background }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60 }}
          onEndReachedThreshold={0.6}
          onEndReached={() => { if (!words && list.status === 'CanLoadMore') list.loadMore(PAGE) }}
          ListHeaderComponent={apps.length > 1 ? <Chips options={[{ value: 'all' as const, label: 'All' }, ...apps.map(value => ({ value, label: IMPORTED_CHAT_SOURCE_NAMES[value] }))]} value={source} onChange={setSource} /> : null}
          ListEmptyComponent={loading ? <SkeletonRows rows={8} /> : <View style={{ paddingTop: 40 }}><Hint>{found.error ? 'Could not search. Check your connection and try again.' : 'No matches.'}</Hint></View>}
          ListFooterComponent={!words && list.status === 'LoadingMore' ? <ActivityIndicator style={{ paddingVertical: 20 }} color={theme.muted as string} /> : null}
          renderSectionHeader={({ section }) => <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 4, paddingTop: 20, paddingBottom: 4 }}>{section.title}</T>}
          renderItem={({ item }) => (
            <Pressable accessible accessibilityRole="button" accessibilityLabel={`${item.title}, ${IMPORTED_CHAT_SOURCE_NAMES[item.source]}, ${chatDay(item.updatedAt)}`}
              onPress={() => router.push({ pathname: '/imported/[id]', params: { id: item.chatId } })}
              style={({ pressed }) => ({ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 4, opacity: pressed ? 0.6 : 1 })}>
              <ImportedAppLogo source={item.source} />
              <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{item.title}</T>
              <T style={{ color: theme.muted, fontSize: 14 }}>{chatDay(item.updatedAt)}</T>
            </Pressable>
          )}
        />
      )}
    </>
  )
}
