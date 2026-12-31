import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native'
import { Image } from 'expo-image'
import { useHeaderHeight } from '@react-navigation/elements'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { encodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import { folderChangeText, savedFolderChange } from '../../../../src/shared/agents/folder-changes'
import { localPathName } from '../../../../src/shared/agents/local-paths'
import type { RemoteAvailability } from '../../../../src/shared/agents/remote-thread-state'
import {
  joinedReply, pendingPrivateApprovals, pendingPrivateQuestions, replyGroups, type SyncedMessage,
} from '../../../../src/shared/agents/synced-thread-messages'
import { movedToComputerText } from '../../../../src/shared/agents/thread-move-text'
import { useAuth } from '../../contexts/AuthContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAgentRecord } from '../../hooks/useAgentRecord'
import { useAllPages } from '../../hooks/useAllPages'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useRemoteThread } from '../../hooks/useRemoteThread'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { syncedMessages, syncedRoomMessage, type ComputerThread } from '../../lib/syncedThread'
import type { RoomMessageRecord } from '../../lib/roomMessages'
import { NO_TRANSCRIPT_PAGING } from '../../lib/transcriptPaging'
import type { AgentRecord } from '../../services/agentThreadService'
import { api, mutateConvex, type Id } from '../../services/convexClient'
import { useOpenPlans } from '../billing/AppStorePlans'
import { LiveStatus, SystemLine } from '../chat/bubbles'
import { ApprovalCard, CardButton } from '../chat/cards'
import { MessageCapsule } from '../chat/MessageCapsule'
import { TranscriptList } from '../chat/TranscriptList'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { ConversationHeader } from '../navigation/nativeHeader'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { TranscriptSkeleton } from '../ui/Skeleton'
import { AgentQuestionCard } from './AgentQuestionCard'
import { EarlierThread, ReadOnlyMessage } from './EarlierThread'

const PAGE_ACTIONS = { loadOlder() {}, loadNewer() {}, showLatest() {}, keepPages() {} }

/**
 * A synced thread that runs on one of the person's computers (internal/develop/private-threads.md): read it here,
 * continue it there while Overlay is open on that computer, or continue it in a new cloud thread.
 */
export function ComputerThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { theme } = useTheme()
  const router = useRouter()
  const { user } = useAuth()
  const ready = useNativeDataReady()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const copy = useLiveResource(api.agents.localThreadCopies.get, ready && workspaceId ? { workspaceId, copyId: id as Id<'localThreadCopies'> } : null)
  const { agent } = useAgentRecord(copy.data ? workspaceId : null, copy.data?.agentId ?? '')
  // The thread moved to the cloud: its link opens the cloud thread.
  const movedTo = copy.data?.movedTo
  useEffect(() => {
    if (movedTo) router.replace({ pathname: '/dm/[id]', params: { id: movedTo } })
  }, [movedTo, router])
  if (copy.data === null || copy.error || agent === null) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <CreatureEmpty title="Thread unavailable" detail="It was deleted, or it isn’t saved to your account anymore." shape="cloud" color="#94a3b8" action="Back" onAction={() => router.back()} />
      </View>
    )
  }
  if (!copy.data || movedTo || !agent || !user || !workspaceId) return <View style={{ flex: 1, backgroundColor: theme.background }}><TranscriptSkeleton /></View>
  return <ComputerThreadView key={id} workspaceId={workspaceId} userId={user.id} copy={copy.data} agent={agent} />
}

type Row = { id: string; message: SyncedMessage; shown: RoomMessageRecord; line: string | null }

function ComputerThreadView({ workspaceId, userId, copy, agent }: { workspaceId: string; userId: string; copy: ComputerThread; agent: AgentRecord }) {
  const { theme, isDark: dark } = useTheme()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const openPlans = useOpenPlans()
  const [starting, setStarting] = useState(false)
  const [sentCount, setSentCount] = useState(0)
  const copyId = copy.copyId as Id<'localThreadCopies'>
  const args = useMemo(() => ({ workspaceId, copyId }), [copyId, workspaceId])
  const pages = useAllPages(api.agents.localThreadCopies.messages, args)
  const saved = useMemo(() => syncedMessages(pages.rows), [pages.rows])
  const remote = useRemoteThread({ workspaceId, copyId: copy.copyId, saved, complete: pages.complete })
  const cloudAllowed = useLiveResource(api.agents.threadMoves.cloudAllowed, { workspaceId })
  const { continuing, running } = remote
  const computer = copy.computerName ?? 'your computer'

  const rows = useMemo(() => replyGroups(remote.messages).map((group, index, groups): Row => {
    const message = joinedReply(group)
    const change = savedFolderChange(group.at(-1)!, localPathName)
    return {
      id: message.id, message, line: change ? folderChangeText(change) : null,
      shown: syncedRoomMessage(message, running && index === groups.length - 1 && message.role === 'assistant'),
    }
  }), [remote.messages, running])
  const latest = rows.at(-1)
  const approvals = latest && continuing && !running ? pendingPrivateApprovals(latest.message) : []
  const questions = latest && continuing && !running ? pendingPrivateQuestions(latest.message) : []
  const live = latest?.shown.status === 'generating'
  const mounted = useMemo(() => new Set(rows.filter((row) => row.shown.status === 'generating').map((row) => row.id)), [rows])
  const renderRow = useCallback((row: Row) => (
    <View style={{ paddingTop: 14 }}>
      <ReadOnlyMessage message={row.shown} workspaceId={workspaceId} agent={agent} userId={userId} theme={theme} dark={dark} />
      {row.line ? <SystemLine text={row.line} theme={theme} /> : null}
    </View>
  ), [agent, dark, theme, userId, workspaceId])

  const continueInCloud = async () => {
    if (cloudAllowed.data === false) { openPlans(workspaceId); return }
    if (starting) return
    setStarting(true)
    try {
      const { conversationId } = await mutateConvex(api.agents.localThreadCopies.continueInCloud, { workspaceId, copyId })
      router.replace({ pathname: '/dm/[id]', params: { id: conversationId } })
    } catch (reason) {
      Alert.alert('Could not start a cloud thread', errorText(reason, 'Check your connection and try again.'))
      setStarting(false)
    }
  }
  const last = copy.continuesImportId ? { kind: 'import' as const, id: copy.continuesImportId }
    : copy.continuesConversationId ? { kind: 'cloud' as const, id: copy.continuesConversationId } : null

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingBottom: insets.bottom }}>
      <ConversationHeader title={agent.name} subtitle={copy.title || undefined}
        avatar={<AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={30} />}
        onPressTitle={() => router.push({ pathname: '/agent/[id]', params: { id: agent.id } })} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={headerHeight}>
        {pages.complete || rows.length ? (
          <TranscriptList
            rows={rows}
            renderRow={renderRow}
            paging={NO_TRANSCRIPT_PAGING}
            actions={PAGE_ACTIONS}
            theme={theme}
            followKey={sentCount}
            keepMounted={mounted}
            contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 10 }}
            keyboardShouldPersistTaps="handled"
            header={last ? (
              <EarlierThread workspaceId={workspaceId} agent={agent} userId={userId} theme={theme} dark={dark} last={last}
                after={last.kind === 'cloud' ? movedToComputerText({ computerName: copy.computerName, synced: true }) : undefined} />
            ) : undefined}
            empty={<View style={{ flex: 1, justifyContent: 'center' }}><T style={{ color: theme.muted, fontSize: 16, textAlign: 'center' }}>Nothing said yet.</T></View>}
          />
        ) : <TranscriptSkeleton />}
        {running && !live ? (
          <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
            <LiveStatus avatar={<AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={30} working />} label="Thinking" theme={theme} />
          </View>
        ) : null}
        {approvals.length || questions.length ? (
          <View style={{ paddingHorizontal: 14, paddingBottom: 10, gap: 8 }}>
            {approvals.length ? (
              <ApprovalCard key={approvals.map((item) => item.id).join()} canRespond theme={theme} dark={dark}
                requests={approvals.map((item) => ({ approvalId: item.id, toolName: item.toolName, input: item.input }))}
                onDecide={(approved) => remote.answer({ approvals: approvals.map((item) => ({ id: item.id, approved })) })} />
            ) : questions.slice(0, 1).map((item) => (
              <AgentQuestionCard key={item.toolCallId} question={encodeRunQuestions(item.questions)} canAnswer theme={theme}
                onAnswer={(answer) => remote.answer({ answers: [{ toolCallId: item.toolCallId, answer }] })} />
            ))}
          </View>
        ) : null}
        {remote.lost ? <SystemLine text={`Stopped because ${computer} isn’t available`} theme={theme} /> : null}
        {remote.error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14, lineHeight: 20, textAlign: 'center', paddingHorizontal: 24, paddingBottom: 8 }}>{remote.error}</T> : null}
        {continuing ? (
          <>
            <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 24, paddingBottom: 7 }}>
              <Image alt="" source="sf:laptopcomputer" style={{ width: 17, height: 14 }} contentFit="contain" tintColor={theme.muted as string} />
              <T numberOfLines={1} style={{ flex: 1, color: theme.muted, fontSize: 13.5 }}>
                <T style={{ color: theme.foreground, fontSize: 13.5, fontFamily: 'GeistMedium' }}>{computer}</T>
                {copy.folderName ? ` · ${copy.folderName}` : ''}
              </T>
            </View>
            <MessageCapsule value={remote.draft} onChangeText={remote.setDraft} placeholder={`Message ${agent.name}`}
              onSend={() => { setSentCount((count) => count + 1); void remote.send() }} onStop={remote.stop}
              generating={running} sending={!remote.ready} disabled={running || !remote.ready} />
          </>
        ) : (
          <ContinueBar computer={computer} availability={remote.availability} starting={starting} onThere={remote.start} onCloud={() => void continueInCloud()}
            onSettings={() => router.push(copy.environmentId ? { pathname: '/computers/[id]', params: { id: copy.environmentId } } : '/computers')} />
        )}
      </KeyboardAvoidingView>
    </View>
  )
}

const BAR: Record<RemoteAvailability, (computer: string) => [title: string, note: string]> = {
  online: (computer) => [`This thread is on ${computer}`, 'Online'],
  offline: (computer) => [`${capital(computer)} is offline`, 'Open Overlay on it to continue there'],
  off: (computer) => [`${capital(computer)} is off for agents`, 'Turn it on to continue there'],
  removed: () => ['This computer was removed', 'You can still read the thread'],
  unknown: (computer) => [`This thread is on ${computer}`, 'Open Overlay on it to continue there'],
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** In place of the message box: where the thread runs, and the ways to go on. */
function ContinueBar({ computer, availability, starting, onThere, onCloud, onSettings }: {
  computer: string
  availability: RemoteAvailability
  starting: boolean
  onThere: () => void
  onCloud: () => void
  onSettings: () => void
}) {
  const { theme, isDark: dark } = useTheme()
  const [title, note] = BAR[availability](computer)
  return <NoticeBar title={title} note={note} online={availability === 'online'}>
    {availability === 'online' ? <View style={{ flex: 1 }}><CardButton primary label="Continue there" disabled={starting} onPress={onThere} dark={dark} theme={theme} /></View> : null}
    {availability === 'off' ? <View style={{ flex: 1 }}><CardButton primary label="Open settings" disabled={starting} onPress={onSettings} dark={dark} theme={theme} /></View> : null}
    <View style={{ flex: 1.25 }}><CardButton label="Continue in the cloud" busy={starting} onPress={onCloud} dark={dark} theme={theme} /></View>
  </NoticeBar>
}

export function NoticeBar({ title, note, online = false, children }: { title: string; note: string; online?: boolean; children?: React.ReactNode }) {
  const { theme } = useTheme()
  return (
    <View style={{ marginHorizontal: 12, marginBottom: 4, padding: 14, gap: 13, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 5 }}>
        <Image alt="" source="sf:laptopcomputer" style={{ width: 24, height: 20 }} contentFit="contain" tintColor={theme.foreground as string} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T numberOfLines={2} style={{ color: theme.foreground, fontSize: 16, lineHeight: 21, fontFamily: 'GeistMedium' }}>{title}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {online ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#22c55e' }} /> : null}
            <T style={{ flexShrink: 1, color: theme.muted, fontSize: 13.5, lineHeight: 19 }}>{note}</T>
          </View>
        </View>
      </View>
      {children ? <View style={{ flexDirection: 'row', gap: 8 }}>{children}</View> : null}
    </View>
  )
}
