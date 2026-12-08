import React, { useMemo, useState } from 'react'
import { FlatList, Pressable, TextInput, View } from 'react-native'
import { Search } from 'lucide-react-native'
import { useTheme } from '../../hooks/useTheme'
import type { ThreadBundle } from '../../services/agentThreadService'
import { T } from '../shell/primitives'
import { NativePageSheet } from '../ui/NativePageSheet'
import { ListRow } from '../ui/primitives'

type AgentThread = NonNullable<ThreadBundle>['threads'][number]

/** "Today 3:04 PM", "Yesterday", "Nov 28", as the web sidebar shows thread times. */
export function threadWhen(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp)
  const today = new Date(now)
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  if (timestamp >= startOfToday) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (timestamp >= startOfToday - 86_400_000) return 'Yesterday'
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  })
}

/** Active threads newest first, then archived ones, filtered by title. */
export function visibleAgentThreads(threads: readonly AgentThread[], query: string, showArchived: boolean): AgentThread[] {
  const words = query.trim().toLowerCase()
  return threads
    .filter((thread) => showArchived || !thread.archivedAt)
    .filter((thread) => !words || (thread.title || 'New thread').toLowerCase().includes(words))
    .sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)) || b.lastModified - a.lastModified)
}

/**
 * Every thread with an agent, as the web's agent sidebar lists them: switch to
 * any of them, start a new one, or show archived threads.
 */
export function AgentThreadsSheet({
  open,
  onClose,
  threads,
  activeConversationId,
  onOpenThread,
  onNewThread,
}: {
  open: boolean
  onClose: () => void
  threads: readonly AgentThread[]
  activeConversationId: string
  onOpenThread: (conversationId: string) => void
  onNewThread: () => void
}) {
  const { theme } = useTheme()
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const archivedCount = threads.filter((thread) => thread.archivedAt).length
  const rows = useMemo(() => visibleAgentThreads(threads, query, showArchived), [threads, query, showArchived])
  const close = () => {
    setQuery('')
    onClose()
  }
  const link = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
      <T style={{ color: theme.foreground, fontSize: 14, fontFamily: 'GeistMedium' }}>{label}</T>
    </Pressable>
  )
  return (
    <NativePageSheet visible={open} onClose={close} title="Threads">
      {open ? (
        <View style={{ flex: 1, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.surfaceSubtle, paddingHorizontal: 12, borderRadius: 8 }}>
            <Search size={15} color={theme.muted} />
            <TextInput
              accessibilityLabel="Search threads"
              placeholder="Search threads"
              placeholderTextColor={theme.muted}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              style={{ flex: 1, paddingVertical: 11, color: theme.foreground, fontFamily: 'Geist', fontSize: 15 }}
            />
          </View>
          <FlatList
            data={rows}
            keyExtractor={(thread) => String(thread.conversationId)}
            style={{ marginHorizontal: -16 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={
              query ? null : (
                <ListRow
                  theme={theme}
                  title="New thread"
                  icon="edit"
                  iconSfSymbol="square.and.pencil"
                  onPress={() => {
                    close()
                    onNewThread()
                  }}
                />
              )
            }
            renderItem={({ item }) => (
              <ListRow
                theme={theme}
                title={item.title || 'New thread'}
                subtitle={item.archivedAt ? 'Archived' : item.isMain ? 'Main thread' : undefined}
                detail={threadWhen(item.lastModified)}
                selected={String(item.conversationId) === activeConversationId}
                onPress={() => {
                  close()
                  if (String(item.conversationId) !== activeConversationId) onOpenThread(String(item.conversationId))
                }}
              />
            )}
            ListEmptyComponent={
              <T style={{ color: theme.muted, fontSize: 14, textAlign: 'center', paddingVertical: 24 }}>
                {query ? `No threads match “${query.trim()}”.` : 'No threads yet.'}
              </T>
            }
            ListFooterComponent={
              archivedCount ? link(showArchived ? 'Hide archived' : `Show archived (${archivedCount})`, () => setShowArchived(!showArchived)) : null
            }
          />
        </View>
      ) : null}
    </NativePageSheet>
  )
}
