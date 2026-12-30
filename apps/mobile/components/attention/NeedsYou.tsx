import React, { useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, TextInput, View, useWindowDimensions } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { needsYouKey, type NeedsYouItem } from '../../../../src/shared/attention/needs-you'
import { useAgentDirectory, type DirectoryAgent } from '../../hooks/useAgentDirectory'
import { useNeedsYou } from '../../hooks/useNeedsYou'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { submitRunApproval, submitRunInput } from '../../services/conversationActionsService'
import { api, mutateConvex } from '../../services/convexClient'
import { AgentQuestionCard } from '../agents/AgentQuestionCard'
import { ApprovalCard } from '../chat/cards'
import { PillButton } from '../creatures/PillButton'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { GlassSurface } from '../ui/GlassSurface'
import { Group, GroupRow } from '../ui/Grouped'
import { SheetModal } from '../ui/SheetModal'

type Agent = DirectoryAgent

/** This ask, not just its run or task: a run can ask again, and a task sent back returns for review. */
const askKey = (item: NeedsYouItem) => `${needsYouKey(item)}:${item.requestedAt}`

function agentFor(item: NeedsYouItem, agents: readonly Agent[] | null | undefined): Agent | undefined {
  if (item.kind === 'review') return agents?.find((agent) => agent.principalId === item.assigneePrincipalId)
  // An AI chat has no agent of its own: the workspace's Overlay agent answers it.
  return agents?.find((agent) => item.thread.agentId ? agent.id === item.thread.agentId : agent.isDefault)
}

function barText(item: NeedsYouItem, agent: Agent | undefined): string {
  if (item.kind === 'approval') return 'Needs your OK'
  if (item.kind === 'question') return 'Has a question'
  return agent ? 'Finished a task' : 'A task is ready to check'
}

/** Above the tabs: who is waiting, and how many. It opens the card that goes through them one by one. */
export function NeedsYouBar({ shown, bottom }: { shown: boolean; bottom: number }) {
  const { theme, isDark } = useTheme()
  const { workspaceId, open: items, later } = useNeedsYou()
  const { agents } = useAgentDirectory(items.length ? workspaceId : null)
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set())
  const waiting = items.filter((item) => !sent.has(askKey(item)))
  const first = waiting[0]
  const agent = first ? agentFor(first, agents) : undefined
  return (
    <>
      {first && shown ? (
        <View style={{ position: 'absolute', left: 21, right: 21, bottom }}>
          <GlassSurface interactive style={{ borderRadius: 27, borderCurve: 'continuous', overflow: 'hidden' }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${agent ? `${agent.name}: ` : ''}${barText(first, agent)}. ${waiting.length} waiting`}
              onPress={() => { hapticSelect(); setOpen(true) }}
              style={{ height: 54, paddingLeft: 11, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              {agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={32} />
                : <Image alt="" source="sf:checkmark.circle" style={{ width: 26, height: 26 }} contentFit="contain" tintColor={theme.muted as string} />}
              <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>{barText(first, agent)}</T>
              <View style={{ height: 38, paddingHorizontal: 13, borderRadius: 19, justifyContent: 'center', backgroundColor: theme.surfaceMuted }}>
                <T style={{ color: theme.muted, fontSize: 13.5 }}>{waiting.length === 1 ? 'Open' : `${waiting.length} waiting`}</T>
              </View>
            </Pressable>
          </GlassSurface>
        </View>
      ) : null}
      {workspaceId ? (
        <NeedsYouSheet visible={open} workspaceId={workspaceId} items={waiting} agents={agents} onClose={() => setOpen(false)}
          onLater={() => { setOpen(false); later() }} onDone={(item) => setSent((current) => new Set(current).add(askKey(item)))} />
      ) : null}
    </>
  )
}

function NeedsYouSheet({ visible, workspaceId, items, agents, onClose, onLater, onDone }: {
  visible: boolean
  workspaceId: string
  items: readonly NeedsYouItem[]
  agents: readonly Agent[] | null | undefined
  onClose: () => void
  onLater: () => void
  onDone: (item: NeedsYouItem) => void
}) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const [index, setIndex] = useState(0)
  const at = Math.max(0, Math.min(index, items.length - 1))
  const item = items[at]
  const agent = item ? agentFor(item, agents) : undefined
  const openIt = () => {
    if (!item) return
    onClose()
    // The page opens once the sheet has started to leave.
    setTimeout(() => {
      if (item.kind === 'review') router.push({ pathname: '/work/[id]', params: { id: item.taskId } })
      else {
        const type = item.thread.conversationType
        router.push({ pathname: type === 'personal' ? '/chat/[id]' : type === 'dm' ? '/dm/[id]' : '/channel/[id]', params: { id: item.thread.conversationId } })
      }
    }, 280)
  }
  return (
    <SheetModal visible={visible} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
        <View style={{ maxHeight: height * 0.82, marginHorizontal: 6, marginBottom: 6, borderRadius: 40, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#141417' : theme.background }}>
          <View style={{ alignSelf: 'center', marginTop: 7, width: 38, height: 5, borderRadius: 3, backgroundColor: theme.mutedLight, opacity: 0.5 }} />
          {item ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 22, paddingRight: 12, paddingTop: 10, minHeight: 54 }}>
                <Pressable accessibilityRole="button" accessibilityLabel={item.kind === 'review' ? 'Open the task' : `Open the conversation with ${agent?.name ?? 'Overlay'}`} onPress={openIt}
                  style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                  {agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={32} /> : null}
                  <T numberOfLines={1} style={{ flexShrink: 1, color: theme.muted, fontSize: 15 }}>{agent?.name ?? (item.kind === 'review' ? 'Ready to check' : 'Overlay')}</T>
                  <Image alt="" source="sf:chevron.right" style={{ width: 8, height: 12 }} contentFit="contain" tintColor={theme.mutedLight as string} />
                </Pressable>
                {items.length > 1 ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Step symbol="chevron.left" label="Previous" disabled={at === 0} onPress={() => setIndex(at - 1)} />
                    <T style={{ color: theme.muted, fontSize: 15, fontVariant: ['tabular-nums'] }}>{`${at + 1} of ${items.length}`}</T>
                    <Step symbol="chevron.right" label="Next" disabled={at >= items.length - 1} onPress={() => setIndex(at + 1)} />
                  </View>
                ) : null}
              </View>
              <ScrollView bounces={false} keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(20, Math.min(insets.bottom, 34)), gap: 14 }}>
                <Ask key={askKey(item)} item={item} workspaceId={workspaceId} agentName={agent?.name} onOpen={openIt} onDone={() => { hapticNotify(); onDone(item) }} />
                <Pressable accessibilityRole="button" onPress={onLater} style={{ alignSelf: 'center', minHeight: 44, paddingHorizontal: 20, justifyContent: 'center' }}>
                  <T style={{ color: theme.muted, fontSize: 15 }}>Answer later</T>
                </Pressable>
              </ScrollView>
            </>
          ) : (
            <View style={{ alignItems: 'center', paddingHorizontal: 28, paddingTop: 26, paddingBottom: 40, gap: 4 }}>
              <T style={{ color: theme.foreground, fontSize: 21, lineHeight: 27, fontFamily: 'GeistSemibold' }}>Nothing needs you</T>
              <T style={{ color: theme.muted, fontSize: 15.5 }}>You’re all caught up.</T>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </SheetModal>
  )
}

function Step({ symbol, label, disabled, onPress }: { symbol: string; label: string; disabled: boolean; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={() => { hapticSelect(); onPress() }}
      style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.3 : 1 }}>
      <Image alt="" source={`sf:${symbol}`} style={{ width: 9, height: 15 }} contentFit="contain" tintColor={theme.muted as string} />
    </Pressable>
  )
}

/** How long a given answer shows before the next one comes up. */
const SETTLED_MS = 650

function Ask({ item, workspaceId, agentName, onOpen, onDone }: { item: NeedsYouItem; workspaceId: string; agentName?: string; onOpen: () => void; onDone: () => void }) {
  const { theme, isDark } = useTheme()
  const settle = async (work: Promise<unknown>) => {
    await work
    setTimeout(onDone, SETTLED_MS)
  }
  if (item.kind === 'review') return <Review item={item} workspaceId={workspaceId} agentName={agentName} onOpen={onOpen} settle={settle} />
  const conversationId = item.thread.conversationId
  return (
    <>
      <T numberOfLines={2} style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>{item.thread.title}</T>
      {item.kind === 'question' ? (
        <AgentQuestionCard question={item.question} canAnswer theme={theme}
          onAnswer={(text) => settle(submitRunInput({ conversationId, agentRunId: item.runId, token: item.token, text }, { workspaceId }))} />
      ) : (
        <ApprovalCard requests={item.requests} canRespond theme={theme} dark={isDark}
          onDecide={(approved) => settle(submitRunApproval({ conversationId, agentRunId: item.runId, token: item.token, approved }, { workspaceId }))} />
      )}
    </>
  )
}

/** Sends a finished task back. The comment is what the agent reads when it picks the task up again. */
export async function sendTaskBack(workspaceId: string, taskId: string, note: string): Promise<void> {
  await mutateConvex(api.work.browse.addComment, { workspaceId, workItemId: taskId, body: `Changes requested: ${note.trim()}` })
  await mutateConvex(api.work.browse.move, { workspaceId, id: taskId, status: 'progress' })
}

export async function approveTask(workspaceId: string, taskId: string): Promise<void> {
  await mutateConvex(api.work.browse.update, { workspaceId, id: taskId, status: 'done' })
}

function Review({ item, workspaceId, agentName, onOpen, settle }: {
  item: Extract<NeedsYouItem, { kind: 'review' }>
  workspaceId: string
  agentName?: string
  onOpen: () => void
  settle: (work: Promise<unknown>) => Promise<void>
}) {
  const { theme } = useTheme()
  const [note, setNote] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'Approved' | 'Sent back'>('idle')
  const [error, setError] = useState('')
  const run = async (work: () => Promise<void>, done: 'Approved' | 'Sent back') => {
    if (state !== 'idle') return
    setState('busy')
    setError('')
    try {
      await settle(work())
      setState(done)
    } catch (reason) {
      setState('idle')
      setError(errorText(reason, 'Could not save that. Try again.'))
    }
  }
  const settled = state === 'Approved' || state === 'Sent back'
  return (
    <>
      <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 21, lineHeight: 27, letterSpacing: -0.3, fontFamily: 'GeistSemibold' }}>{item.title}</T>
      {note === null ? <Group><GroupRow symbol="checklist" title="Open the task" onPress={onOpen} /></Group> : (
        <TextInput autoFocus multiline value={note} onChangeText={setNote} accessibilityLabel="What should change" placeholder={agentName ? `What should ${agentName} change?` : 'What should change?'}
          placeholderTextColor={theme.muted}
          style={{ minHeight: 96, maxHeight: 200, padding: 16, paddingTop: 14, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontFamily: 'Geist', fontSize: 16.5, lineHeight: 23, textAlignVertical: 'top' }} />
      )}
      {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14 }}>{error}</T> : null}
      <View style={{ gap: 8 }}>
        {note === null ? (
          <>
            <PillButton label={settled ? state : 'Approve'} busy={state === 'busy'} disabled={settled} onPress={() => void run(() => approveTask(workspaceId, item.taskId), 'Approved')} />
            {settled ? null : <PillButton label="Ask for changes" variant="secondary" disabled={state !== 'idle'} onPress={() => setNote('')} />}
          </>
        ) : (
          <>
            <PillButton label={settled ? state : 'Send back'} busy={state === 'busy'} disabled={settled || !note.trim()} onPress={() => void run(() => sendTaskBack(workspaceId, item.taskId, note), 'Sent back')} />
            {settled ? null : <PillButton label="Cancel" variant="plain" disabled={state !== 'idle'} onPress={() => setNote(null)} />}
          </>
        )}
      </View>
    </>
  )
}
