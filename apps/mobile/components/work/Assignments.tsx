import React from 'react'
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { usePaginatedQuery } from 'convex/react'
import type { AssignmentExecution } from '../../../../src/shared/work/assignment-execution'
import { assignmentWorkState } from '../../../../src/shared/work/assignment-state'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useTheme } from '../../hooks/useTheme'
import { openConversationDestination } from '../../lib/notificationRouting'
import { api } from '../../services/convexClient'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { SettingsPage } from '../ui/SettingsPage'
import { WorkMarkdown } from './WorkMarkdown'
import { WorkStatusIcon } from './WorkParts'

const PAGE = 30

export type AssignmentList = { items: readonly AssignmentExecution[]; loading: boolean; more: (() => void) | null }

/** Work one agent handed to another, newest first. */
export function useAssignments(workspaceId: string | null, view: 'personal' | 'workspace'): AssignmentList {
  const ready = useNativeDataReady()
  const { results, status, loadMore } = usePaginatedQuery(api.work.browse.assignments, ready && workspaceId ? { workspaceId, view } : 'skip', { initialNumItems: PAGE })
  // A page can hold only runs this person can't see. Go on until one shows, or there are none.
  const none = results.length === 0
  useEffect(() => {
    if (none && status === 'CanLoadMore') loadMore(PAGE)
  }, [loadMore, none, status])
  return {
    items: results,
    loading: status === 'LoadingFirstPage' || status === 'LoadingMore' || (none && status === 'CanLoadMore'),
    more: !none && status === 'CanLoadMore' ? () => loadMore(PAGE) : null,
  }
}

function Glyph({ item }: { item: AssignmentExecution }) {
  const { theme, isDark } = useTheme()
  const { glyph } = assignmentWorkState(item)
  if (glyph === 'failed') return <Image alt="" source="sf:exclamationmark.circle" style={{ width: 22, height: 22 }} contentFit="contain" tintColor={isDark ? '#f87171' : '#dc2626'} />
  return <WorkStatusIcon status={glyph} theme={theme} size={22} />
}

function Face({ item, size }: { item: AssignmentExecution; size: number }) {
  const { theme, isDark } = useTheme()
  return <AgentAvatar agent={{ name: item.agentName, isDefault: item.agent.isDefault, avatarColor: item.agent.avatarColor, avatarShape: item.agent.avatarShape }} dark={isDark} foreground={theme.foreground} size={size} />
}

/** A run in the list, drawn like a task. There is nothing to tick: the agents settle it between them. */
export function AssignmentRow({ item, onOpen }: { item: AssignmentExecution; onOpen: () => void }) {
  const { theme } = useTheme()
  const state = assignmentWorkState(item)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[item.title, item.agentName, state.label].join(', ')}
      onPress={onOpen}
      style={({ pressed }) => ({ minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, opacity: pressed ? 0.6 : 1 })}
    >
      <View style={{ width: 24, alignItems: 'center' }}><Glyph item={item} /></View>
      <View style={{ flex: 1 }}>
        <T numberOfLines={1} style={{ color: state.group === 'done' ? theme.muted : theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{item.title}</T>
        <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13.5, lineHeight: 18 }}>{state.tag?.text ?? state.label}</T>
      </View>
      <Face item={item} size={26} />
    </Pressable>
  )
}

/** `/work/run`: what one agent asked of another, and what came of it. */
export function AssignmentScreen({ id, view }: { id: string; view: 'personal' | 'workspace' }) {
  const { activeWorkspaceId } = useWorkspace()
  const router = useRouter()
  const { theme } = useTheme()
  const { items, loading, more } = useAssignments(activeWorkspaceId, view)
  const item = items.find((entry) => entry.assignmentId === id)
  // It can be further down than the first page.
  useEffect(() => {
    if (!item) more?.()
  }, [item, more])
  if (!item) return (
    <>
      <Stack.Screen options={{ title: '', headerLargeTitle: false }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        {loading || more ? <ActivityIndicator color={theme.muted} /> : <CreatureEmpty title="Not available" detail="It may belong to a thread you can’t see." action="Back" onAction={() => router.back()} />}
      </ScrollView>
    </>
  )
  const state = assignmentWorkState(item)
  const attempt = item.attemptOrdinal ?? 1
  const thread = (conversationId: string) => () => void openConversationDestination(router, conversationId)
  const texts = [
    ['Brief', item.brief],
    ['Result', item.status === 'completed' ? item.result?.summary : undefined],
    ['What went wrong', item.result?.failureReason],
    ['Why it was left out', item.disposition === 'excluded' ? item.dispositionReason : undefined],
  ] as const
  return (
    <SettingsPage title="">
      <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 25, lineHeight: 31, fontFamily: 'GeistSemibold', letterSpacing: -0.6, paddingHorizontal: 4 }}>{item.title}</T>
      {state.group === 'review' ? <T style={{ color: theme.muted, fontSize: 16, lineHeight: 23, paddingHorizontal: 4 }}>{`${item.agentName} is waiting for you. Answer in the thread to let it go on.`}</T> : null}
      <Group>
        <GroupRow picture={<Glyph item={item} />} title="Status" value={state.label} />
        <GroupRow picture={<Face item={item} size={22} />} title="Agent" value={item.agentName} />
        {attempt > 1 ? <GroupRow symbol="arrow.counterclockwise" title="Attempt" value={String(attempt)} /> : null}
      </Group>
      <Group>
        <GroupRow symbol="bubble.left" title="Open thread" onPress={thread(item.conversationId)} />
        <GroupRow symbol="arrow.turn.up.left" title="Where it was asked" value={item.parent.title} onPress={thread(item.parent.conversationId)} />
      </Group>
      {texts.map(([label, text]) => text ? (
        <Group key={label} label={label}>
          <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}><WorkMarkdown text={text} theme={theme} /></View>
        </Group>
      ) : null)}
    </SettingsPage>
  )
}
