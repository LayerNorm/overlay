import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, TextInput, View } from 'react-native'
import { useNetInfo } from '@react-native-community/netinfo'
import { Search } from 'lucide-react-native'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useTheme } from '../../hooks/useTheme'
import { useThreadSearch } from '../../hooks/useThreadSearch'
import type { ThreadSearch, ThreadSearchMatch } from '../../services/threadSearch'
import { T } from '../shell/primitives'
import { NativePageSheet } from '../ui/NativePageSheet'
import { ListRow } from '../ui/primitives'

function when(createdAt: number): string {
  return new Date(createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

type Props = {
  search: ThreadSearch
  /** Who wrote a result, for rooms. */
  authorOf?: (match: ThreadSearchMatch) => string
  onOpenResult: (id: string) => void
}

/** Searches a whole thread and opens a result where it is. It starts again each time it opens. */
export function ThreadSearchSheet({ open, onClose, onOpenResult, ...props }: Props & { open: boolean; onClose: () => void }) {
  return (
    <NativePageSheet visible={open} onClose={onClose} title="Search in thread">
      {open ? <ThreadSearchContent {...props} onOpenResult={(id) => { onClose(); onOpenResult(id) }} /> : null}
    </NativePageSheet>
  )
}

export function ThreadSearchContent({ search, authorOf, onOpenResult }: Props) {
  const { theme } = useTheme()
  const signedIn = useNativeDataReady()
  const network = useNetInfo()
  const offline = network.isConnected === false || network.isInternetReachable === false
  const [query, setQuery] = useState('')
  const found = useThreadSearch(search, query, signedIn && !offline)

  let status: string | undefined
  let retry: (() => void) | undefined
  if (!signedIn) status = 'Sign in to search this thread.'
  else if (offline) status = 'You’re offline. Connect to search this thread.'
  else if (!found.words) status = 'Search every message in this thread.'
  else if (found.failed && !found.matches.length) {
    status = 'Couldn’t search this thread.'
    retry = found.retry
  } else if (!found.searching && !found.matches.length) status = `No messages match “${found.words}”.`

  const link = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
      <T style={{ color: theme.foreground, fontSize: 14, fontFamily: 'GeistMedium' }}>{label}</T>
    </Pressable>
  )
  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.surfaceSubtle, paddingHorizontal: 12, borderRadius: 8 }}>
        <Search size={15} color={theme.muted} />
        <TextInput
          accessibilityLabel="Search in thread"
          placeholder="Search in thread"
          placeholderTextColor={theme.muted}
          value={query}
          onChangeText={setQuery}
          editable={signedIn}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={{ flex: 1, paddingVertical: 11, color: theme.foreground, fontFamily: 'Geist', fontSize: 15 }}
        />
      </View>
      {status ? (
        <View style={{ paddingVertical: 24, gap: 4 }}>
          <T accessibilityLiveRegion="polite" style={{ color: theme.muted, fontSize: 14, textAlign: 'center' }}>{status}</T>
          {retry ? link('Try again', retry) : null}
        </View>
      ) : found.searching ? (
        <ActivityIndicator accessibilityLabel="Searching" color={theme.muted} style={{ paddingVertical: 24 }} />
      ) : (
        <FlatList
          data={found.matches}
          keyExtractor={match => match.key}
          // Rows have the sheet's side padding already.
          style={{ marginHorizontal: -16 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => (
            <ListRow
              theme={theme}
              title={`${authorOf?.(item) ?? item.authorName ?? 'Member'} · ${when(item.createdAt)}`}
              subtitle={item.excerpt.replace(/\s+/g, ' ').trim() || 'Attachment'}
              onPress={() => onOpenResult(item.id)}
            />
          )}
          ListFooterComponent={!found.hasMore ? null : found.loadingMore
            ? <ActivityIndicator accessibilityLabel="Loading more results" color={theme.muted} style={{ minHeight: 44 }} />
            : link(found.failed ? 'Couldn’t load more. Try again' : 'Show more results', found.showMore)}
        />
      )}
    </View>
  )
}
