import React, { useEffect, useMemo, useState } from 'react'
import { AccessibilityInfo, Alert, Animated, Easing, Pressable, ScrollView, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Check, CircleAlert, LoaderCircle, MessageCircleQuestion, Square } from 'lucide-react-native'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import {
  THREAD_ACTIVITY_LABELS,
  type ThreadActivityStatus,
} from '../../../../src/shared/agents/thread-activity'
import type { AgentRecord, ThreadActivity, ThreadBundle } from '../../services/agentThreadService'
import { AgentAvatar } from '../shell/AgentAvatar'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { SkeletonRows } from '../ui/Skeleton'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useNow } from '../../hooks/useNow'
import type { ComputerThread } from '../../lib/syncedThread'
import { api } from '../../services/convexClient'
import { archiveAgentThread, renameAgentThread } from '../../services/agentThreadService'
import { updateRoomParticipantState } from '../../services/collaborationService'
import { errorText } from '../../lib/errorText'
import { HoldMenu, type MenuGroups } from '../motion/HoldMenu'
import { Group, GroupRow } from '../ui/Grouped'
import { SheetGrip, SheetModal } from '../ui/SheetModal'

type Thread = NonNullable<ThreadBundle>['threads'][number]

const ICONS = { working: LoaderCircle, needs_input: MessageCircleQuestion, ready: Check, failed: CircleAlert, cancelled: Square }

/** Web's sidebar status mark: only unreviewed or live work shows one. */
function ThreadStatus({ status }: { status?: ThreadActivityStatus }) {
  const { theme } = useTheme()
  const [spin] = useState(() => new Animated.Value(0))
  const [reduced, setReduced] = useState(true)
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced)
  }, [])
  useEffect(() => {
    if (status !== 'working' || reduced) return
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }))
    loop.start()
    return () => loop.stop()
  }, [status, reduced, spin])
  if (!status || status === 'idle' || status === 'completed') return null
  const Icon = ICONS[status]
  const color = status === 'failed' ? theme.chatAlertErrorText : theme.muted
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  return (
    <Animated.View
      accessibilityLabel={THREAD_ACTIVITY_LABELS[status]}
      style={status === 'working' ? { transform: [{ rotate }] } : undefined}
    >
      <Icon size={15} color={color as string} />
    </Animated.View>
  )
}

function relativeTime(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/**
 * An agent's threads, as web lists them under the agent in the sidebar: the
 * pinned ones first and then the newest, with live status, and archived threads folded at the end. Hold one for its
 * actions.
 */
export function AgentThreadsSheet({
  visible,
  agent,
  bundle,
  activity,
  currentId,
  onOpen,
  onNewThread,
  onClose,
}: {
  visible: boolean
  agent: AgentRecord
  bundle: ThreadBundle | undefined
  activity: ThreadActivity | undefined
  currentId: string
  onOpen: (conversationId: string) => void
  onNewThread: () => void
  onClose: () => void
}) {
  const { theme, isDark } = useTheme()
  const [showArchived, setShowArchived] = useState(false)
  const statuses = useMemo(
    () => new Map((activity ?? []).map((item) => [item.conversationId, item.status])),
    [activity],
  )
  const router = useRouter()
  const { activeWorkspaceId } = useWorkspace()
  const copies = useLiveResource(api.agents.localThreadCopies.list, visible && activeWorkspaceId ? { workspaceId: activeWorkspaceId } : null)
  const onComputers = (copies.data ?? []).filter((copy: ComputerThread) => copy.agentId === agent.id)
  const openCopy = (copyId: string) => {
    onClose()
    // The page opens once the sheet has started to leave.
    setTimeout(() => router.push({ pathname: '/computer-thread/[id]', params: { id: copyId } }), 320)
  }
  const threads = bundle?.threads ?? []
  const active = threads.filter((thread) => !thread.archivedAt).sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || b.lastModified - a.lastModified)
  const archived = threads.filter((thread) => thread.archivedAt)
  const now = useNow()
  const { top } = useSafeAreaInsets()
  const change = (action: Promise<unknown>, failed: string) =>
    void action.catch((reason: unknown) => Alert.alert(failed, errorText(reason, 'Check your connection and try again.')))
  const rename = (thread: Thread) => Alert.prompt('Rename thread', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Save', onPress: (value?: string) => {
      const title = value?.trim()
      if (title && title !== thread.title && activeWorkspaceId) change(renameAgentThread(activeWorkspaceId, agent.id, thread.conversationId, title), 'Could not rename the thread')
    } },
  ], 'plain-text', thread.title)
  // The same choices as holding a thread on the web. A thread you only read has none.
  const actions = (thread: Thread): MenuGroups => {
    if (!activeWorkspaceId || thread.joined === false) return []
    const id = thread.conversationId
    const status = statuses.get(id)
    const unread = status === 'ready' || status === 'failed' || status === 'cancelled'
    const set = (state: Parameters<typeof updateRoomParticipantState>[1]) => change(updateRoomParticipantState(id, state), 'Could not update the thread')
    const archive = () => change(archiveAgentThread(activeWorkspaceId, agent.id, id, !thread.archivedAt), thread.archivedAt ? 'Could not bring it back' : 'Could not archive the thread')
    if (thread.archivedAt) return [[{ label: 'Restore', icon: 'tray.and.arrow.up', onPress: archive }]]
    return [
      [
        ...(thread.startedBy ? [] : [{ label: 'Rename', icon: 'pencil', onPress: () => rename(thread) }]),
        { label: thread.pinnedAt ? 'Unpin' : 'Pin to top', icon: thread.pinnedAt ? 'pin.slash' : 'pin', onPress: () => set({ pinned: !thread.pinnedAt }) },
        // Only a finished reply can be read or unread.
        ...(unread ? [{ label: 'Mark as read', icon: 'envelope.open', onPress: () => set({ markRead: true }) }]
          : status === 'completed' ? [{ label: 'Mark as unread', icon: 'envelope.badge', onPress: () => set({ markUnread: true }) }] : []),
        { label: thread.muted ? 'Turn on notifications' : 'Turn off notifications', icon: thread.muted ? 'bell' : 'bell.slash', onPress: () => set({ notificationLevel: thread.muted ? 'all' : 'muted' }) },
      ],
      [{ label: 'Archive', icon: 'archivebox', onPress: archive }],
    ]
  }
  const row = (thread: Thread, index: number) => {
    const status = statuses.get(thread.conversationId)
    const current = thread.conversationId === currentId
    return (
      <View key={thread.conversationId}>
        {index ? <View style={{ height: 0.5, marginLeft: 16, backgroundColor: theme.border }} /> : null}
        <HoldMenu groups={() => actions(thread)} background={theme.surfaceSubtle as string} radius={18}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: current }}
          accessibilityLabel={[
            thread.title,
            thread.pinnedAt ? 'pinned' : null,
            status && status !== 'idle' && status !== 'completed' ? THREAD_ACTIVITY_LABELS[status] : null,
            thread.startedBy ? `started by ${thread.startedBy.displayName}` : null,
          ].filter(Boolean).join(', ')}
          onPress={() => {
            hapticSelect()
            onOpen(thread.conversationId)
          }}
          style={({ pressed }) => ({
            minHeight: 52,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 16,
            backgroundColor: pressed ? theme.surfaceMuted : 'transparent',
          })}
        >
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              fontFamily: current ? 'GeistMedium' : 'Geist',
              fontSize: 16,
              color: thread.archivedAt ? theme.muted : theme.foreground,
            }}
          >
            {thread.title || 'Untitled thread'}
          </Text>
          {thread.pinnedAt && !thread.archivedAt ? <Image alt="" source="sf:pin.fill" style={{ width: 11, height: 11 }} contentFit="contain" tintColor={theme.mutedLight as string} /> : null}
          <ThreadStatus status={status} />
          {/* Someone else's shared thread shows who started it. */}
          {thread.startedBy ? <MemberAvatar name={thread.startedBy.displayName} photoUrl={thread.startedBy.photoUrl} size={18} /> : null}
          <Text style={{ fontFamily: 'Geist', fontSize: 13, color: theme.mutedLight, fontVariant: ['tabular-nums'] }}>
            {relativeTime(thread.lastModified, now)}
          </Text>
          {current ? <Image source="sf:checkmark" style={{ width: 13, height: 13 }} tintColor={theme.foreground as string} /> : null}
        </Pressable>
        </HoldMenu>
      </View>
    )
  }
  const card = { borderRadius: 18, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, overflow: 'hidden' } as const
  return (
    // Not a system page sheet: the menu over a held thread is placed by where the thread is in the window.
    <SheetModal visible={visible} onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" style={{ height: top + 12 }} onPress={onClose} />
      <View style={{ flex: 1, borderTopLeftRadius: 34, borderTopRightRadius: 34, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.background }}>
        <SheetGrip>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, paddingTop: 8 }}>
          <SheetButton symbol="xmark" label="Close" onPress={onClose} />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={24} />
            <Text accessibilityRole="header" style={{ fontFamily: 'GeistSemibold', fontSize: 17, color: theme.foreground }}>Threads</Text>
          </View>
          <SheetButton symbol="square.and.pencil" label="New thread" onPress={onNewThread} />
        </View>
        </SheetGrip>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40, gap: 22 }}>
          {bundle === undefined ? (
            <View style={[card, { padding: 16 }]}>
              <SkeletonRows rows={5} />
            </View>
          ) : active.length ? (
            <View style={card}>{active.map(row)}</View>
          ) : (
            <Text style={{ fontFamily: 'Geist', fontSize: 15, color: theme.muted, textAlign: 'center', paddingTop: 24 }}>
              No threads yet.
            </Text>
          )}
          {onComputers.length ? (
            <Group label="On your computers" hint="These stay on your computer. Read them here, or continue them.">
              {onComputers.map((copy) => (
                <GroupRow key={copy.copyId} symbol="laptopcomputer" title={copy.title || 'Untitled thread'} onPress={() => openCopy(copy.copyId)}
                  detail={[copy.computerName ?? 'Your computer', copy.folderName].filter(Boolean).join(' · ')} />
              ))}
            </Group>
          ) : null}
          {archived.length ? (
            <View style={{ gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showArchived }}
                onPress={() => setShowArchived(!showArchived)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16 }}
              >
                <Text style={{ fontFamily: 'GeistMedium', fontSize: 13, color: theme.muted }}>
                  Archived · {archived.length}
                </Text>
                <Image
                  source={showArchived ? 'sf:chevron.down' : 'sf:chevron.right'}
                  style={{ width: 9, height: 9 }}
                  contentFit="contain"
                  tintColor={theme.muted as string}
                />
              </Pressable>
              {showArchived ? <View style={card}>{archived.map(row)}</View> : null}
            </View>
          ) : null}
        </ScrollView>
      </View>
    </SheetModal>
  )
}

function SheetButton({ symbol, label, onPress }: { symbol: string; label: string; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? theme.surfaceMuted : theme.surfaceSubtle,
      })}
    >
      <Image source={`sf:${symbol}`} style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.foreground as string} />
    </Pressable>
  )
}
