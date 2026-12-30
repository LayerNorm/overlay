/**
 * An agent's one page: who it is, its threads, how it looks, what it knows and can use, what it does by itself, and
 * who can use it. Every change saves as it is made. Longer parts (instructions, apps, computer, files) open as pages
 * of their own on the same route.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, KeyboardAvoidingView, ScrollView, TextInput, View } from 'react-native'
import type { Computer } from '@overlay/workspace-contracts'
import { useHeaderHeight } from '@react-navigation/elements'
import { Stack, useRouter } from 'expo-router'
import Animated, { interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAgentRecord } from '../../hooks/useAgentRecord'
import { useAgentCheckIn } from '../../hooks/useAgentCheckIn'
import { useAgentNeedsModel } from '../../hooks/useAgentNeedsModel'
import { useThreadSteps } from '../../hooks/useThreadSteps'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import type { ChatModel } from '@overlay/app-core'
import { modelsForAgentVisibility } from '../../../../src/shared/ai/gateway/byok-model-conversion'
import { defaultAgentModelId } from '../../lib/agentModelChoice'
import { agentModelName } from '../../lib/agentModelName'
import { DEFAULT_AGENT_AVATAR_COLOR } from '../../lib/agentCreature'
import { AGENT_TOOL_GROUPS, enabledAgentToolGroupIds, toolIdsForEnabledGroups } from '../../lib/agentToolGroups'
import { computerStatusLabel } from '../../lib/computerStatus'
import { formatSchedule } from '../../lib/automationSchedule'
import { errorText } from '../../lib/errorText'
import { hapticSelect } from '../../lib/haptics'
import { getRequestWorkspaceId } from '../../services/appApi'
import { archiveAgent, destroyAgentComputer, provisionAgentComputer, restoreAgent } from '../../services/agentsService'
import { archiveAgentThread, removeAgentThread, renameAgentThread, type AgentComputer } from '../../services/agentThreadService'
import { removeRoomParticipant, updateRoomParticipantState } from '../../services/collaborationService'
import { api, type Id } from '../../services/convexClient'
import { openAgentThread } from '../../services/shellService'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { FeatureGate } from '../ui/FeatureGate'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { AgentComputerPanel } from './AgentComputerPreview'
import { Page, type SectionProps } from './AgentPageFrame'
import { CheckInPage, MemoriesPage, ModelPage } from './AgentSetupPages'
import { AssignmentsPage, ChangesPage, ProgressPage, planSummary } from './AgentThreadPages'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { listTimeLabel } from '../../lib/replyBubbles'
import { Fold } from '../motion/Fold'
import { HoldMenu } from '../motion/HoldMenu'
import { showToast } from '../motion/Toast'
import { AgentThreadsSheet } from './AgentThreadsSheet'
import { LiveCreature, LookPicker } from './LookPicker'
import { activeThreads, threadActions } from './threadActions'

type PageProps = { agentId: string; conversationId?: string; section?: string }

export function AgentPage({ agentId, conversationId, section }: PageProps): React.ReactElement {
  const { theme } = useTheme()
  const { isFeatureEnabled } = useAppSession()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const record = useAgentRecord(workspaceId, agentId)
  if (!isFeatureEnabled('agents')) return <FeatureGate title="Agents are turned off" />
  const { agent } = record
  if (agent === null || (record.error && !agent)) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: 1 }}>
        <CreatureEmpty title="Agent unavailable" detail="It may have been archived, or you no longer have access to it." shape="cloud" color="#64748b" />
      </ScrollView>
    )
  }
  if (!agent || !workspaceId) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background }}>
        <ActivityIndicator color={theme.muted as string} />
      </View>
    )
  }
  const shared = { workspaceId, agent, save: record.save }
  if (section === 'instructions') return <InstructionsPage {...shared} />
  if (section === 'apps') return <AppsPage {...shared} />
  if (section === 'computer') return <ComputerPage {...shared} />
  if (section === 'files') return <FilesPage {...shared} conversationId={conversationId} />
  if (section === 'progress') return <ProgressPage {...shared} conversationId={conversationId} />
  if (section === 'changes') return <ThreadChanges {...shared} conversationId={conversationId} />
  if (section === 'assignments') return <AssignmentsPage {...shared} conversationId={conversationId} />
  if (section === 'memories') return <MemoriesPage {...shared} />
  if (section === 'check-in') return <CheckInPage {...shared} />
  if (section === 'model') return <ModelPage {...shared} />
  return <Overview {...shared} conversationId={conversationId} />
}

/** This agent's own computer: undefined while it loads, null when it has none. */
function useAgentComputer(workspaceId: string, agentId: string): AgentComputer | null | undefined {
  const { capabilities } = useAppSession()
  const ready = useNativeDataReady()
  const computers = useLiveResource(api.computers.browse.list, ready && capabilities.computers ? { workspaceId } : null)
  if (!capabilities.computers || computers.error) return null
  if (computers.data === undefined) return undefined
  return computers.data?.find((computer) => computer.ownerType === 'agent' && computer.ownerId === agentId) ?? null
}


/** The thread's changed files, with the pull requests it opened. */
function ThreadChanges(props: SectionProps & { conversationId?: string }) {
  const ready = useNativeDataReady()
  const bundle = useLiveResource(api.agents.threads.bundle, ready ? { workspaceId: props.workspaceId, agentId: props.agent.id } : null)
  const thread = bundle.data?.threads.find((item) => item.conversationId === props.conversationId)
  return <ChangesPage {...props} pullRequests={bundle.loading ? undefined : thread?.pullRequests ?? []} />
}

function Overview({ workspaceId, agent, save, conversationId }: SectionProps & { conversationId?: string }) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const ready = useNativeDataReady()
  const { capabilities, chatModels: allChatModels, uiSettings, isFeatureEnabled } = useAppSession()
  // A workspace agent works for everyone, so it never runs on one person's own subscription.
  const chatModels = useMemo(() => modelsForAgentVisibility<ChatModel>(allChatModels, agent.visibility), [allChatModels, agent.visibility])
  const [threadsOpen, setThreadsOpen] = useState(false)
  const [accessOpen, setAccessOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const scope = ready ? { workspaceId } : null
  const bundle = useLiveResource(api.agents.threads.bundle, scope ? { ...scope, agentId: agent.id } : null)
  const activity = useLiveResource(api.agents.threads.activity, scope ? { ...scope, agentId: agent.id } : null)
  const automations = useLiveResource(api.automations.browse.list, scope && isFeatureEnabled('automations') ? { ...scope, includeAgentBound: true } : null)
  const room = useLiveResource(api.collaboration.rooms.state, scope && conversationId ? { ...scope, conversationId: conversationId as Id<'conversations'> } : null)
  const computer = useAgentComputer(workspaceId, agent.id)
  const steps = useThreadSteps(workspaceId, conversationId).activity
  const checkIn = useAgentCheckIn(workspaceId, agent.id)
  const needsModel = useAgentNeedsModel(agent)

  // The big creature goes into the bar as the page moves up, and its name takes over there.
  const top = useHeaderHeight()
  const scrolled = useSharedValue(0)
  const onScroll = useAnimatedScrollHandler((event) => {
    scrolled.set(Math.min(1, Math.max(0, (event.contentOffset.y + top) / 120)))
  })
  const big = useAnimatedStyle(() => {
    const gone = scrolled.get()
    return { opacity: 1 - gone * gone, transform: [{ scale: 1 - gone * 0.55 }] }
  })
  const small = useAnimatedStyle(() => ({ opacity: interpolate(scrolled.get(), [0.67, 1], [0, 1], 'clamp') }))
  const [lookOpen, setLookOpen] = useState(false)

  const editable = Boolean(agent.canEdit)
  // The Overlay agent keeps its own name, job and mark.
  const styled = editable && !agent.isDefault
  const chief = agent.agentRole === 'personal_chief' || agent.agentRole === 'workspace_chief'
  const threads = bundle.data?.threads ?? []
  const active = activeThreads(threads)
  const status = new Map((activity.data ?? []).map((item) => [item.conversationId, item.status]))
  const actions = threadActions(workspaceId, agent.id, status)
  const thread = threads.find((item) => item.conversationId === conversationId)
  // It has a row of its own.
  const checkInId = checkIn.state?.exists && checkIn.state.ownedByViewer ? checkIn.state.automationId : undefined
  const mine = automations.data?.filter((item) => item.agentId === agent.id && item._id !== checkInId) ?? []
  const groups = enabledAgentToolGroupIds(agent.allowedToolIds, agent.isDefault)
  const apps = AGENT_TOOL_GROUPS.filter((group) => group.id !== 'computer' && groups.has(group.id)).length
  const modelLabel = agent.modelId === defaultAgentModelId(chatModels, uiSettings.defaultActModelId) ? 'Auto' : agentModelName(agent.modelId, chatModels)
  const me = room.data?.participants.find((person) => person.principalId === room.data?.currentPrincipalId && person.status === 'active')
  const shared = room.data?.audience?.kind === 'workspace'
  const startedByOther = Boolean(thread?.startedBy)

  const openSection = (section: string) => router.push({ pathname: '/agent/[id]', params: { id: agent.id, section, ...(conversationId ? { thread: conversationId } : {}) } })
  const run = async (action: () => Promise<unknown>, failed: string, leave?: () => void) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      if (getRequestWorkspaceId() === workspaceId) leave?.()
    } catch (reason) {
      Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(false)
    }
  }
  const auto = agent.permissionMode === 'auto'
  const setAuto = (on: boolean) => {
    if (!on) { void save({ permissionMode: 'ask' }); return }
    Alert.alert(`Let ${agent.name} act without asking?`, 'It will type, run commands, click and use apps without your approval, including in automations.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Allow', onPress: () => void save({ permissionMode: 'auto' }) },
    ])
  }
  const rename = () => Alert.prompt('Rename thread', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Save', onPress: (title?: string) => {
      const next = title?.trim()
      if (next && next !== thread?.title) void run(() => renameAgentThread(workspaceId, agent.id, conversationId!, next), 'Could not rename the thread')
    } },
  ], 'plain-text', thread?.title ?? '')
  const newThread = () => void run(async () => {
    const result = await openAgentThread(workspaceId, agent.id, true)
    if (result && getRequestWorkspaceId() === workspaceId) router.replace(`/dm/${result.conversationId}` as never)
  }, 'Could not start a thread')
  const openThread = (id: string) => {
    setThreadsOpen(false)
    if (id === conversationId) router.back()
    else router.replace(`/dm/${id}` as never)
  }
  const toAgents = () => router.dismissTo('/(tabs)/agents')
  const archived = (text: string, restore: () => Promise<unknown>) => () => {
    toAgents()
    showToast({ text, icon: 'archivebox', undo: () => void restore().catch((reason: unknown) => Alert.alert('Could not bring it back', errorText(reason, 'Check your connection and try again.'))) })
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerTitleAlign: 'center',
          headerTitle: () => (
            <Animated.View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 220 }, small]}>
              <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={28} />
              <T numberOfLines={1} style={{ flexShrink: 1, color: theme.foreground, fontSize: 17, fontFamily: 'GeistSemibold' }}>{agent.name}</T>
            </Animated.View>
          ),
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More" hidden={!thread && !(editable && !agent.isDefault && !chief)}>
          <Stack.Toolbar.MenuAction
            icon="magnifyingglass"
            hidden={!thread}
            onPress={() => router.dismissTo({ pathname: '/dm/[id]', params: { id: conversationId!, search: String(Date.now()) } })}
          >
            Search in thread
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="pencil" hidden={!thread || (startedByOther && !thread.joined)} disabled={busy} onPress={rename}>
            Rename thread
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="rectangle.portrait.and.arrow.right"
            hidden={!thread || !shared || !me}
            disabled={busy}
            onPress={() => void run(() => removeRoomParticipant(conversationId!, me!.principalId), 'Could not leave the thread', toAgents)}
          >
            Leave thread
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon={thread?.archivedAt ? 'tray.and.arrow.up' : 'archivebox'}
            hidden={!thread || (startedByOther && !thread.joined)}
            disabled={busy}
            onPress={() => void run(
              () => archiveAgentThread(workspaceId, agent.id, conversationId!, !thread?.archivedAt),
              'Could not update the thread',
              thread?.archivedAt ? undefined : archived('Thread archived', () => archiveAgentThread(workspaceId, agent.id, conversationId!, false)),
            )}
          >
            {thread?.archivedAt ? 'Unarchive thread' : 'Archive thread'}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="trash"
            destructive
            hidden={!thread || startedByOther}
            disabled={busy}
            onPress={() => Alert.alert('Delete this thread?', 'This cannot be undone.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => void run(() => removeAgentThread(workspaceId, agent.id, conversationId!), 'Could not delete the thread', toAgents) },
            ])}
          >
            Delete thread
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="archivebox"
            destructive
            hidden={!styled || chief}
            disabled={busy}
            onPress={() => Alert.alert(`Archive ${agent.name}?`, 'It leaves your agents and stops answering. You can bring it back from Archived.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Archive', style: 'destructive', onPress: () => void run(() => archiveAgent(workspaceId, agent.id), 'Could not archive this agent', archived(`${agent.name} archived`, () => restoreAgent(workspaceId, agent.id))) },
            ])}
          >
            {`Archive ${agent.name}`}
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}
      >
        <View style={{ alignItems: 'center', gap: 14 }}>
          <Animated.View style={[{ transformOrigin: 'bottom' }, big]}><LiveCreature agent={agent} size={112} /></Animated.View>
          <View style={{ alignSelf: 'stretch', gap: 2 }}>
            <InlineField
              label="Name"
              value={agent.name}
              editable={styled}
              required
              maxLength={60}
              onSave={(name) => void save({ name })}
              style={{ fontFamily: 'GeistSemibold', fontSize: 26, lineHeight: 32, letterSpacing: -0.6, color: theme.foreground as string }}
            />
            {styled && !chief ? (
              <InlineField
                label="What it is for"
                value={agent.description ?? ''}
                placeholder="What is it for?"
                editable
                multiline
                maxLength={500}
                onSave={(description) => void save({ description })}
                style={{ fontFamily: 'Geist', fontSize: 16, lineHeight: 22, color: theme.muted as string }}
              />
            ) : (
              <T style={{ color: theme.muted, fontSize: 16, lineHeight: 22, textAlign: 'center', paddingHorizontal: 24 }}>{agentRoleLine(agent) ?? ''}</T>
            )}
          </View>
        </View>

        <Group label="Threads" inset={16}>
          {active.slice(0, 3).map((item) => {
            const doing = status.get(item.conversationId)
            return (
              <HoldMenu key={item.conversationId} groups={() => actions(item)} background={theme.surfaceSubtle as string} radius={18}>
                <GroupRow
                  title={item.title || 'Untitled thread'}
                  value={doing === 'needs_input' ? 'Needs you' : doing === 'working' ? 'Now' : listTimeLabel(item.lastModified)}
                  chevron={false}
                  onPress={() => openThread(item.conversationId)}
                />
              </HoldMenu>
            )
          })}
          {threads.length > Math.min(3, active.length) ? <GroupRow title="All threads" value={active.length ? String(active.length) : undefined} onPress={() => setThreadsOpen(true)} /> : null}
          <GroupRow symbol="square.and.pencil" title="New thread" chevron={false} disabled={busy} onPress={newThread} />
        </Group>

        {thread ? (
          <Group label="This thread">
            <GroupRow symbol="checklist" title="Progress" value={planSummary(steps?.plan)} onPress={() => openSection('progress')} />
            <GroupRow symbol="plus.forwardslash.minus" title="Changes" value={steps?.edits.length ? `${steps.edits.length} ${steps.edits.length === 1 ? 'file' : 'files'}` : ''} onPress={() => openSection('changes')} />
            <GroupRow symbol="arrow.triangle.branch" title="Assignments" onPress={() => openSection('assignments')} />
            <GroupRow symbol="folder" title="Files" onPress={() => openSection('files')} />
          </Group>
        ) : null}

        <Group>
          {styled ? (
            <View>
              <GroupRow symbol="paintpalette" title="Look" chevron={false} value={lookOpen ? 'Done' : undefined} onPress={() => { hapticSelect(); setLookOpen(!lookOpen) }} />
              <Fold open={lookOpen}>
                <LookPicker
                  shape={agent.avatarShape ?? 'circle'}
                  color={agent.avatarColor ?? DEFAULT_AGENT_AVATAR_COLOR}
                  onShape={(avatarShape) => void save({ avatarShape })}
                  onColor={(avatarColor) => void save({ avatarColor })}
                />
              </Fold>
            </View>
          ) : null}
          {editable ? <GroupRow symbol="text.quote" title="Instructions" onPress={() => openSection('instructions')} /> : null}
          <GroupRow symbol="square.grid.2x2" title="Apps and tools" value={`${apps} on`} onPress={() => openSection('apps')} />
          {capabilities.computers && (editable || computer) ? (
            <GroupRow symbol="desktopcomputer" title="Computer" value={computerStatusLabel(computer)} onPress={() => openSection('computer')} />
          ) : null}
          <GroupRow symbol="bookmark" title="Memories" onPress={() => openSection('memories')} />
          {thread ? null : <GroupRow symbol="folder" title="Files" onPress={() => openSection('files')} />}
        </Group>

        {isFeatureEnabled('automations') ? (
          <Group label="Automations">
            {mine.map((item) => (
              <GroupRow
                key={item._id}
                symbol="clock"
                title={item.name || item.title || 'Automation'}
                detail={item.enabled === false ? 'Paused' : formatSchedule(item.schedule, item.timezone)}
                onPress={() => router.push({ pathname: '/automations', params: { id: item._id } })}
              />
            ))}
            {checkIn.state ? <GroupRow symbol="sun.max" title="Daily check-in" value={checkIn.summary} onPress={() => openSection('check-in')} /> : null}
            <GroupRow symbol="plus" title="Add automation" chevron={false} onPress={() => router.push({ pathname: '/automation-edit', params: { agentId: agent.id } })} />
          </Group>
        ) : null}

        <Group hint={me ? `You hear from ${agent.name} in this thread when it finishes or needs you.` : undefined}>
          <GroupRow symbol="cpu" title="Model" value={needsModel ? 'Choose one' : modelLabel} onPress={editable ? () => openSection('model') : undefined} />
          <GroupRow
            symbol="person.2"
            title="Who can use it"
            value={agent.visibility === 'creator' ? 'Only you' : 'Everyone'}
            onPress={editable && !chief && agent.visibility === 'creator' ? () => setAccessOpen(true) : undefined}
          />
          {me ? (
            <GroupRow
              symbol="bell"
              title="Notifications"
              on={me.notificationLevel !== 'muted'}
              onToggle={(on) => void run(() => updateRoomParticipantState(conversationId!, { notificationLevel: on ? 'all' : 'muted' }), 'Could not change notifications')}
            />
          ) : null}
        </Group>

        {editable ? (
          <Group hint={auto ? `${agent.name} runs everything without asking, including in automations.` : `${agent.name} asks before it types, runs commands or uses your apps.`}>
            <GroupRow symbol="checkmark.shield" title="Act without asking" on={auto} onToggle={setAuto} />
          </Group>
        ) : null}
      </Animated.ScrollView>

      <AgentThreadsSheet
        visible={threadsOpen}
        agent={agent}
        bundle={bundle.data}
        activity={activity.data}
        currentId={conversationId ?? ''}
        onClose={() => setThreadsOpen(false)}
        onOpen={openThread}
        onNewThread={() => { setThreadsOpen(false); newThread() }}
      />

      <ChoiceSheet visible={accessOpen} title="Who can use it" hint={`Only you can use ${agent.name}. Sharing it with everyone in the workspace can’t be undone.`} onClose={() => setAccessOpen(false)}>
        <Group inset={16}>
          <GroupRow title="Only you" chosen chevron={false} onPress={() => setAccessOpen(false)} />
          <GroupRow title="Everyone in the workspace" chevron={false} onPress={() => { setAccessOpen(false); void save({ visibility: 'workspace' }) }} />
        </Group>
      </ChoiceSheet>
    </>
  )
}

/** Text edited where it stands: tap it, type, and it saves when you leave it. */
function InlineField({ label, value, placeholder, editable, required = false, multiline = false, maxLength, onSave, style }: {
  label: string
  value: string
  placeholder?: string
  editable: boolean
  required?: boolean
  multiline?: boolean
  maxLength: number
  onSave: (value: string) => void
  style: { fontFamily: string; fontSize: number; lineHeight: number; letterSpacing?: number; color: string }
}) {
  const { theme } = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef({ draft, value, onSave, required })
  useEffect(() => { latest.current = { draft, value, onSave, required } })
  const commit = () => {
    const now = latest.current
    const text = now.draft?.trim()
    if (text !== undefined && text !== now.value && (text || !now.required)) now.onSave(text)
  }
  // Going back while still typing keeps what was typed.
  useEffect(() => () => commit(), [])
  if (!editable) return <T accessibilityRole="header" style={{ ...style, textAlign: 'center' }}>{value}</T>
  // A single line that sets its own line height sits too low in the field on iOS.
  const { lineHeight, ...single } = style
  return (
    <TextInput
      accessibilityLabel={label}
      value={draft ?? value}
      onChangeText={setDraft}
      onBlur={() => { commit(); setDraft(null) }}
      placeholder={placeholder}
      placeholderTextColor={theme.mutedLight}
      multiline={multiline}
      submitBehavior="blurAndSubmit"
      returnKeyType="done"
      textContentType="none"
      autoComplete="off"
      maxLength={maxLength}
      style={{ ...(multiline ? { ...single, lineHeight } : single), textAlign: 'center', paddingHorizontal: 24, paddingVertical: 5 }}
    />
  )
}

function InstructionsPage({ agent, save }: SectionProps) {
  const { theme } = useTheme()
  const router = useRouter()
  const headerHeight = useHeaderHeight()
  const [text, setText] = useState(agent.instructions)
  const [saving, setSaving] = useState(false)
  const changed = text.trim() !== agent.instructions.trim() && Boolean(text.trim())
  const submit = async () => {
    setSaving(true)
    const saved = await save({ instructions: text.trim() })
    setSaving(false)
    if (saved) router.back()
  }
  return (
    <>
      <Stack.Screen options={{ title: 'Instructions' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="prominent" tintColor={theme.foreground as string} disabled={!changed || saving} onPress={() => void submit()}>Save</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingTop: headerHeight + 8, paddingHorizontal: 16, backgroundColor: theme.background }}>
        <TextInput
          accessibilityLabel="Instructions"
          value={text}
          onChangeText={setText}
          editable={Boolean(agent.canEdit)}
          multiline
          scrollEnabled
          textAlignVertical="top"
          style={{ flex: 1, borderRadius: 20, borderCurve: 'continuous', padding: 16, paddingTop: 16, backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontFamily: 'Geist', fontSize: 17, lineHeight: 25 }}
        />
        <View style={{ paddingBottom: 40 }}>
          <Hint>{`Tell ${agent.name} what to do and how to do it, in your own words.`}</Hint>
        </View>
      </KeyboardAvoidingView>
    </>
  )
}

function AppsPage({ agent, save }: SectionProps) {
  const router = useRouter()
  const enabled = enabledAgentToolGroupIds(agent.allowedToolIds, agent.isDefault)
  const editable = Boolean(agent.canEdit)
  const toggle = (id: string, on: boolean) => {
    const next = new Set(enabled)
    if (on) next.add(id)
    else next.delete(id)
    void save({ allowedToolIds: toolIdsForEnabledGroups(next) })
  }
  return (
    <Page title="Apps and tools">
      <Group>
        <GroupRow symbol="puzzlepiece.extension" title="Connect an app" detail="Email, calendar and more" onPress={() => router.push('/tools')} />
      </Group>
      <Group label={`What ${agent.name} can use`} inset={16}>
        {AGENT_TOOL_GROUPS.filter((group) => group.id !== 'computer').map((group) => (
          <GroupRow key={group.id} title={group.label} detail={group.description} on={enabled.has(group.id)} disabled={!editable} onToggle={(on) => toggle(group.id, on)} />
        ))}
      </Group>
    </Page>
  )
}

function ComputerPage({ workspaceId, agent, save }: SectionProps) {
  const { theme } = useTheme()
  const live = useAgentComputer(workspaceId, agent.id)
  const [changed, setChanged] = useState<Computer | null>(null)
  const [busy, setBusy] = useState(false)
  const computer = live && changed?.id === live.id && changed.updatedAt > live.updatedAt ? changed : live
  const enabled = enabledAgentToolGroupIds(agent.allowedToolIds, agent.isDefault)
  const on = enabled.has('computer')
  const change = async (next: boolean) => {
    setBusy(true)
    try {
      const groups = new Set(enabled)
      if (next) groups.add('computer')
      else groups.delete('computer')
      if (!await save({ allowedToolIds: toolIdsForEnabledGroups(groups) })) return
      if (next && (!computer || computer.status === 'error')) await provisionAgentComputer(workspaceId, agent.id, `${agent.name} computer`)
      else if (!next && computer) await destroyAgentComputer(workspaceId, computer.id)
    } catch (reason) {
      Alert.alert(next ? 'Could not set up the computer' : 'Could not remove the computer', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (next: boolean) => {
    if (next || !computer) { void change(next); return }
    Alert.alert(`Delete ${agent.name}’s computer?`, 'Everything saved on it is deleted for good.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void change(false) },
    ])
  }
  return (
    <Page title="Computer">
      <Group hint={`With its own computer, ${agent.name} can open websites, use apps and keep files.`}>
        <GroupRow symbol="desktopcomputer" title="Use a computer" on={on} disabled={busy || live === undefined || !agent.canEdit} onToggle={toggle} />
      </Group>
      {computer ? (
        <View style={{ borderRadius: 20, borderCurve: 'continuous', padding: 16, backgroundColor: theme.surfaceSubtle }}>
          <AgentComputerPanel key={computer.id} computer={computer} agent={agent} theme={theme} canManage={Boolean(agent.canEdit)} onChange={(value) => setChanged(typeof value === 'function' ? value(computer) : value)} />
        </View>
      ) : busy && on ? <ActivityIndicator color={theme.muted as string} /> : null}
    </Page>
  )
}

function FilesPage({ workspaceId, agent, conversationId }: SectionProps & { conversationId?: string }) {
  const { theme } = useTheme()
  const router = useRouter()
  const ready = useNativeDataReady()
  const bundle = useLiveResource(api.agents.threads.bundle, ready && !conversationId ? { workspaceId, agentId: agent.id } : null)
  const latest = bundle.data?.threads.filter((thread) => !thread.archivedAt).sort((a, b) => b.lastModified - a.lastModified)[0]?.conversationId
  const thread = conversationId ?? latest
  const files = useLiveResource(api.files.browse.forConversation, ready && thread ? { workspaceId, conversationId: thread } : null)
  const loading = thread ? files.loading : bundle.loading
  return (
    <Page title="Files">
      {loading ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} /> : files.data?.length ? (
        <Group hint={conversationId ? 'Files from this thread.' : 'Files from its newest thread.'}>
          {files.data.map((file) => (
            <GroupRow key={file._id} symbol={file.kind === 'note' ? 'doc.text' : 'doc'} title={file.name}
              onPress={() => router.push((file.kind === 'note' ? `/note/${file._id}` : `/file/${file._id}`) as never)} />
          ))}
        </Group>
      ) : (
        <CreatureEmpty title="No files yet" detail={`What ${agent.name} makes for you shows up here.`} shape={agent.avatarShape} color={agent.avatarColor} />
      )}
    </Page>
  )
}
