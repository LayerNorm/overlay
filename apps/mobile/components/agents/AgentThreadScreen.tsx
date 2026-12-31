import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Linking, ScrollView, Share, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAuth } from '../../contexts/AuthContext'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { getRequestWorkspaceId } from '../../services/appApi'
import { api, subscribeConvex } from '../../services/convexClient'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useMode } from '../../contexts/ModeContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import { openAgentThread } from '../../services/shellService'
import {
  archiveAgentThread,
  removeAgentThread,
  watchAgent,
  watchAgentComputers,
  watchAgentFiles,
  watchAgentMessages,
  watchAgentThreads,
  watchThreadCompatibility,
  answerAgentQuestion,
  decideAgentApproval,
  sendAgentMessage,
  stopAgentReply,
  type AgentRecord,
  type AgentComputer,
  type AgentFiles,
  type AgentMessages,
  type ThreadActivity,
  type ThreadBundle,
  type ThreadCompatibility,
} from '../../services/agentThreadService'
import { AgentThreadView, END_LINE, FreshAgentThread, type AgentActions, type ThreadRoom } from './AgentThreadViews'
import { EarlierThread } from './EarlierThread'
import { NeedsModelBar } from './AgentSetupPages'
import { MovedToComputerBar } from './MovedToComputerBar'
import { ThreadPlaceChip } from './ThreadPlace'
import { folderChangeText, placeFolderChanges } from '../../../../src/shared/agents/folder-changes'
import { movedToCloudText } from '../../../../src/shared/agents/thread-move-text'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useAgentNeedsModel } from '../../hooks/useAgentNeedsModel'
import { useThreadPlace } from '../../hooks/useThreadPlace'
import { useAttachments } from '../../hooks/useAttachments'
import { useDictation } from '../../hooks/useDictation'
import { useOpenPlans } from '../billing/AppStorePlans'
import { useReplyCounts } from '../../hooks/useReplyCounts'
import { messageLink } from '../../lib/messageLink'
import { reactionsByMessage } from '../../lib/reactions'
import { AgentDirectoryView } from './AgentDirectory'
import { RoomScreen } from '../chat/RoomScreen'
import { ThreadSearchSheet } from '../chat/ThreadSearchSheet'
import type { TranscriptTarget } from '../chat/TranscriptList'
import { addRoomParticipant, removeRoomParticipant, reportRoomMessage, setRoomReaction, subscribeRoomState, updateRoomParticipantState, type NativeRoomState } from '../../services/collaborationService'
import { agentScope } from '@overlay/workspace-contracts/agent-scope'
import type { MentionableAgent } from './AgentMentions'
import { createNote } from '../../services/noteStorage'
import { roomSearch, type ThreadSearchMatch } from '../../services/threadSearch'
import { T } from '../shell/primitives'
import { ConversationHeader, OpeningHeader, TabToolbar } from '../navigation/nativeHeader'
import { AgentAvatar } from '../shell/AgentAvatar'
import type { SidebarList } from '../shell/sidebarList'
import { AgentComputerScreen } from './AgentComputerPreview'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { CardSkeleton, TranscriptSkeleton } from '../ui/Skeleton'
import { keepTitle } from '../motion/Flight'
import { showToast } from '../motion/Toast'
import { AgentPillMenu } from '../navigation/AgentPillMenu'
import { AgentThreadsSheet } from './AgentThreadsSheet'
import { hapticSelect } from '../../lib/haptics'
import { useThreadProposals } from '../work/ThreadProposals'
import { errorText } from '../../lib/errorText'

/** The thread just made here, and whose it is: it is empty, so it opens as that instead of as a page loading. */
let fresh: { id: string; agent: AgentRecord } | null = null

/**
 * While a conversation loads, show nothing for a beat (most open instantly),
 * then the conversation's shape, never a spinner or a line of status text.
 */
function AgentLoading({ kind = 'transcript', id }: { kind?: 'transcript' | 'directory'; id?: string }) {
  const { theme, isDark } = useTheme()
  const insets = useSafeAreaInsets()
  const [made] = useState(() => (fresh && fresh.id === id ? fresh.agent : null))
  const [show, setShow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 250)
    return () => clearTimeout(timer)
  }, [])
  if (made)
    return (
      <View style={{ flex: 1, backgroundColor: theme.background, paddingBottom: insets.bottom }}>
        {id ? <OpeningHeader id={id} /> : null}
        <FreshAgentThread agent={made} theme={theme} dark={isDark} />
      </View>
    )
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {id ? <OpeningHeader id={id} /> : null}
      {show ? (
        kind === 'directory' ? (
          <View style={{ paddingHorizontal: 20, paddingTop: 120 }}>
            <CardSkeleton cards={6} />
          </View>
        ) : (
          <TranscriptSkeleton />
        )
      ) : null}
    </View>
  )
}

/** A conversation or agent that can't be opened: say why and offer the way back. */
function AgentGone({ title, detail }: { title: string; detail: string }) {
  const { theme } = useTheme()
  const router = useRouter()
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: 1 }}>
      <CreatureEmpty
        title={title}
        detail={detail}
        shape="cloud"
        color="#94a3b8"
        action="Back to Agents"
        onAction={() => router.dismissTo('/(tabs)/agents')}
      />
    </ScrollView>
  )
}

/** A centred state for a screen that can't show its usual content: what happened, why, and the way forward. */
function AgentState({
  text,
  title = 'Something went wrong',
  retry,
  action = 'Try again',
}: {
  text: string
  title?: string
  retry?: () => void
  action?: string
}) {
  const { theme } = useTheme()
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: 1 }}>
      <CreatureEmpty title={title} detail={text} shape="cloud" color="#94a3b8" action={retry ? action : undefined} onAction={retry} />
    </ScrollView>
  )
}

export function AgentDirectMessageRoute({
  conversationId,
}: {
  conversationId: string
}) {
  const { activeWorkspaceId } = useWorkspace()
  return (
    <ResolveAgentRoute
      key={`${activeWorkspaceId}:${conversationId}`}
      workspaceId={activeWorkspaceId}
      conversationId={conversationId}
    />
  )
}

function ResolveAgentRoute({
  workspaceId,
  conversationId,
}: {
  workspaceId: string | null
  conversationId: string
}) {
  const [compatibility, set] = useState<ThreadCompatibility | undefined>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!workspaceId) return
    let active = true
    try {
      const stop = watchThreadCompatibility(
        workspaceId,
        conversationId,
        (value) => {
          if (active) set(value)
        },
        (reason) => {
          if (active)
            setError(
              reason instanceof Error
                ? reason.message
                : 'Unable to open conversation.',
            )
        },
      )
      return () => {
        active = false
        stop()
      }
    } catch (reason) {
      void Promise.resolve().then(() => {
        if (active) setError(String(reason))
      })
    }
    return () => {
      active = false
    }
  }, [workspaceId, conversationId, attempt])
  if (error)
    return (
      <AgentState
        text={error}
        retry={() => {
          setError('')
          retry((value) => value + 1)
        }}
      />
    )
  if (!workspaceId || compatibility === undefined)
    return <AgentLoading id={conversationId} />
  if (!compatibility)
    return (
      <AgentGone
        title="Conversation unavailable"
        detail="It may have been deleted, or you no longer have access in this workspace."
      />
    )
  return compatibility.agentId ? (
    <ConnectedAgentThread
      key={`${workspaceId}:${conversationId}:${attempt}`}
      workspaceId={workspaceId}
      agentId={compatibility.agentId}
      conversationId={conversationId}
    />
  ) : (
    <RoomScreen conversationId={conversationId} conversationType="dm" />
  )
}

function ConnectedAgentThread({
  workspaceId,
  agentId,
  conversationId,
}: {
  workspaceId: string
  agentId: string
  conversationId: string
}) {
  const { theme, isDark } = useTheme()
  const { user } = useAuth()
  const { uiSettings } = useAppSession()
  const insets = useSafeAreaInsets()
  const router = useRouter()
  // A new thread is being made, and this page is about to become it.
  const [starting, setStarting] = useState(false)
  const [attempt, retry] = useState(0)
  const [agent, setAgent] = useState<AgentRecord | null>()
  const [bundle, setBundle] = useState<ThreadBundle | undefined>()
  const [activity, setActivity] = useState<ThreadActivity | undefined>()
  const [compatibility, setCompatibility] = useState<
    ThreadCompatibility | undefined
  >()
  /** Undefined while the first page loads, and null while none can be read. */
  const [loaded, setLoaded] = useState<AgentMessages | null>()
  const window = useRef<ReturnType<typeof watchAgentMessages> | null>(null)
  const [pageActions] = useState(() => ({
    loadOlder: () => window.current?.loadOlder(),
    loadNewer: () => window.current?.loadNewer(),
    showLatest: () => window.current?.showLatest(),
    keepPages: (near: ReadonlySet<number>) => window.current?.keepPages(near),
  }))
  const [error, setError] = useState('')
  const [screenOpen, setScreenOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  // "Search in thread" is on the agent's page, which comes back here with a new `search` each time.
  const { search: searchRequest, message: wantedMessage } = useLocalSearchParams<{ search?: string; message?: string }>()
  const [searchSeen, setSearchSeen] = useState(searchRequest)
  if (searchRequest !== searchSeen) {
    setSearchSeen(searchRequest)
    if (searchRequest) setSearching(true)
  }
  const [room, setRoom] = useState<NativeRoomState | null>(null)
  const [target, setTarget] = useState<TranscriptTarget | null>(null)
  const search = useMemo(() => roomSearch(workspaceId, conversationId), [workspaceId, conversationId])
  const [computers, setComputers] = useState<AgentComputer[] | null>()
  const [busy, setBusy] = useState(false)
  const allowed = Boolean(
    bundle?.threads.some((thread) => thread.conversationId === conversationId),
  )
  useEffect(() => {
    let active = true
    const write =
      <T,>(setter: (value: T) => void) =>
      (value: T) => {
        if (active) setter(value)
      }
    const fail = (reason: unknown) => {
      if (active)
        setError(
          reason instanceof Error
            ? reason.message
            : 'Unable to open agent thread.',
        )
    }
    const stops: Array<() => void> = []
    try {
      stops.push(watchAgent(workspaceId, agentId, write(setAgent), fail))
      stops.push(
        watchAgentThreads(
          workspaceId,
          agentId,
          write(setBundle),
          write(setActivity),
          fail,
        ),
      )
      stops.push(
        watchThreadCompatibility(
          workspaceId,
          conversationId,
          write(setCompatibility),
          fail,
        ),
      )
    } catch (reason) {
      fail(reason)
    }
    return () => {
      active = false
      stops.forEach((stop) => stop())
    }
  }, [workspaceId, agentId, conversationId, attempt])
  useEffect(() => {
    if (!allowed) return
    let active = true
    const fail = (reason: unknown) => {
      if (active)
        setError(
          reason instanceof Error
            ? reason.message
            : 'Unable to load messages.',
        )
    }
    try {
      const messages = watchAgentMessages(
        workspaceId,
        conversationId,
        (value) => {
          if (active) setLoaded(value)
        },
        fail,
      )
      window.current = messages
      return () => {
        active = false
        messages.stop()
        if (window.current === messages) window.current = null
        setLoaded(undefined)
      }
    } catch (reason) {
      void Promise.resolve().then(() => fail(reason))
    }
    return () => {
      active = false
    }
  }, [workspaceId, conversationId, allowed, attempt])
  // Results name who wrote them, and a thread can have more than one person.
  // Who is in the thread: search results name their authors, and @mentions know who would join.
  useEffect(() => {
    let active = true
    const stop = subscribeRoomState(conversationId, (value) => {
      if (active) setRoom(value)
    })
    return () => {
      active = false
      stop()
      setRoom(null)
    }
  }, [conversationId])
  // Reactions show at once and settle on what the server says.
  const [reacting, setReacting] = useState<Record<string, boolean>>({})
  const reactions = useMemo(() => {
    const map = reactionsByMessage(room?.reactions)
    for (const [key, on] of Object.entries(reacting)) {
      const [messageId, emoji] = key.split('|') as [string, string]
      const list = (map[messageId] ??= [])
      const chip = list.find((item) => item.emoji === emoji)
      if (on && !chip) list.push({ emoji, count: 1, reactedByCurrentPrincipal: true })
      else if (chip && chip.reactedByCurrentPrincipal !== on) {
        chip.count += on ? 1 : -1
        chip.reactedByCurrentPrincipal = on
        if (!chip.count) list.splice(list.indexOf(chip), 1)
      }
    }
    return map
  }, [reacting, room?.reactions])
  const reactionsNow = useRef(reactions)
  useEffect(() => { reactionsNow.current = reactions }, [reactions])
  const openMessage = useCallback(async (messageId: string) => {
    const opened = window.current
    try {
      const place = await opened?.openMessage(messageId)
      if (window.current !== opened || place === undefined) return
      if (!place) Alert.alert('Message unavailable', 'It may have been deleted.')
      else if (!place.threadRootMessageId) setTarget({ id: messageId })
      else router.push({ pathname: '/thread/[id]', params: { id: place.threadRootMessageId, conversation: conversationId, type: 'dm', message: messageId } })
    } catch {
      if (window.current === opened) Alert.alert('Could not open the message', 'Try again in a moment.')
    }
  }, [conversationId, router])
  // A search result or a link can open the thread at one message.
  const openedMessage = useRef<string | null>(null)
  const isLoaded = Boolean(loaded)
  useEffect(() => {
    if (!wantedMessage || !isLoaded || openedMessage.current === wantedMessage) return
    openedMessage.current = wantedMessage
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Opens the message once; state changes only after the server answers.
    void openMessage(wantedMessage)
  }, [isLoaded, openMessage, wantedMessage])
  const messageIds = useMemo(() => (loaded?.messages ?? []).map((message) => message.id), [loaded?.messages])
  const replyCounts = useReplyCounts(allowed ? workspaceId : null, conversationId, messageIds)
  const proposals = useThreadProposals(allowed ? workspaceId : null, conversationId)
  const attachments = useAttachments(workspaceId)
  const openPlans = useOpenPlans()
  const addToDraft = useRef<((text: string) => void) | null>(null)
  const dictation = useDictation({
    workspaceId,
    onText: useCallback((text: string) => addToDraft.current?.(text), []),
    onPlans: useCallback(() => openPlans(workspaceId), [openPlans, workspaceId]),
  })
  const loadedMessages = useRef<AgentMessages['messages']>([])
  useEffect(() => { loadedMessages.current = loaded?.messages ?? [] }, [loaded?.messages])
  const threadRoom = useMemo<ThreadRoom>(() => ({
    workspaceId,
    reactions,
    replyCounts,
    proposals,
    onReact: (messageId, emoji) => {
      const on = !reactionsNow.current[messageId]?.find((item) => item.emoji === emoji)?.reactedByCurrentPrincipal
      const key = `${messageId}|${emoji}`
      setReacting((current) => ({ ...current, [key]: on }))
      void setRoomReaction(conversationId, messageId, emoji, on)
        .catch(() => Alert.alert('Could not add your reaction', 'Try again in a moment.'))
        .finally(() => setReacting(({ [key]: _done, ...rest }) => rest))
    },
    onThread: (messageId) => router.push({ pathname: '/thread/[id]', params: { id: messageId, conversation: conversationId, type: 'dm' } }),
    onCopy: (text) => {
      void Clipboard.setStringAsync(text)
      showToast({ text: 'Copied', icon: 'doc.on.doc' })
    },
    onCopyLink: (messageId) => {
      void Clipboard.setStringAsync(messageLink(AUTH_BASE_URL, { workspaceId, conversationId, messageId, agentId }))
      showToast({ text: 'Link copied', icon: 'link' })
    },
    onSaveNote: (text) => {
      const title = text.split('\n').find((line) => line.trim())?.replace(/^[#>*\-\s]+|[*_`]/g, '').trim().slice(0, 60) || 'Untitled'
      void createNote({ title, content: text })
        .then(() => showToast({ text: 'Saved to Files', icon: 'checkmark' }))
        .catch(() => Alert.alert('Could not save the note', 'Try again in a moment.'))
    },
    onShare: (text) => void Share.share({ message: text }).catch(() => undefined),
    onMarkUnread: () => {
      keepUnread.current = true
      void updateRoomParticipantState(conversationId, { markUnread: true }).catch(() => undefined)
      router.back()
    },
    onReport: (messageId) => {
      Alert.alert('Report this reply?', 'Workspace admins will review it.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Report', style: 'destructive', onPress: () => void reportRoomMessage(conversationId, { messageId, reason: 'inappropriate' })
          .then(() => Alert.alert('Reported', 'Thanks for telling us.'))
          .catch(() => Alert.alert('Could not send the report', 'Try again in a moment.')) },
      ])
    },
    onShowTurn: (turnId) => {
      const found = loadedMessages.current.find((message) => message.turnId === turnId || message.id === turnId)
      if (found) setTarget({ id: found.id })
    },
  }), [agentId, conversationId, proposals, reactions, replyCounts, router, workspaceId])
  // Reading a thread clears its unread badge, here and on every other device.
  const keepUnread = useRef(false)
  const joined = Boolean(room?.participants.some((person) => person.principalId === room.currentPrincipalId && person.status === 'active'))
  const newest = loaded?.messages.at(-1)
  const readKey = joined && newest ? `${newest.id}:${newest.status ?? ''}` : null
  useFocusEffect(useCallback(() => {
    if (!readKey || keepUnread.current) return
    void updateRoomParticipantState(conversationId, { markRead: true }).catch(() => undefined)
  }, [conversationId, readKey]))
  // Agents of the thread's scope (your own in Personal, shared ones in Workspace) can be brought in by @mention.
  const threadMode = agent ? agentScope(agent) : undefined
  const { agents: scopeAgents } = useAgentDirectory(threadMode ? workspaceId : null, 0, threadMode)
  const { colleagues, mentionable } = useMemo(() => {
    const inThread = new Set((room?.participants ?? [])
      .filter((person) => person.status === 'active' && person.principalType === 'agent')
      .map((person) => person.principalId))
    const usable = (scopeAgents ?? []).filter((item) => !item.archivedAt)
    return {
      colleagues: new Map(usable.map((item) => [item.principalId, item])),
      mentionable: usable.map((item): MentionableAgent => ({ principalId: item.principalId, agent: item, inThread: inThread.has(item.principalId) })),
    }
  }, [room?.participants, scopeAgents])
  useEffect(() => {
    let active = true
    let stop: (() => void) | undefined
    try {
      stop = watchAgentComputers(
        workspaceId,
        (value) => { if (active) setComputers(value) },
        () => { if (active) setComputers(null) },
      )
    } catch {
      // Without the list there is no computer button; the thread itself still works.
    }
    return () => {
      active = false
      stop?.()
    }
  }, [workspaceId])
  const needsModel = useAgentNeedsModel(agent)
  const place = useThreadPlace({ workspaceId, agentId, conversationId, enabled: allowed })
  const moves = useLiveResource(api.agents.threadMoves.forConversation, allowed ? { workspaceId, conversationId } : null).data
  // As one string, so a reply being written does not draw every row again.
  const linesKey = useMemo(() => {
    const placed = placeFolderChanges((loaded?.messages ?? []).filter((message) => !message.deletedAt)
      .map((message) => ({ id: message.id, createdAt: message.createdAt, pending: Boolean(message.delivery) })), place.changes, loaded?.paging.hasOlder ?? false)
    return JSON.stringify([...[...placed.before].map(([id, change]) => [id, folderChangeText(change)]), ...(placed.end ? [[END_LINE, folderChangeText(placed.end)]] : [])])
  }, [loaded?.messages, loaded?.paging.hasOlder, place.changes])
  const lines = useMemo(() => new Map(JSON.parse(linesKey) as [string, string][]), [linesKey])
  const computer = computers?.find((item) => item.ownerType === 'agent' && item.ownerId === agentId)
  const actions = useMemo<AgentActions>(
    () => ({
      approval: (request, approved) =>
        decideAgentApproval(
          workspaceId,
          conversationId,
          user?.id ?? '',
          request,
          approved,
        ),
      answer: (request, text) =>
        answerAgentQuestion(
          workspaceId,
          conversationId,
          user?.id ?? '',
          request,
          text,
        ),
    }),
    [workspaceId, conversationId, user?.id],
  )
  useEffect(() => { if (loaded && fresh?.id === conversationId) fresh = null }, [conversationId, loaded])
  const opening =
    agent === undefined ||
    bundle === undefined ||
    compatibility === undefined ||
    (allowed && loaded === undefined)
  if (!user) return <AgentState title="Signed out" text="Sign in to continue." />
  if (error && (!agent || opening))
    return (
      <AgentState
        text={error}
        retry={() => {
          setError('')
          retry((value) => value + 1)
        }}
      />
    )
  if (opening) return <AgentLoading id={conversationId} />
  // The directory hides archived and private agents, so a missing agent most
  // often means it was archived from its editor or profile.
  if (!agent)
    return (
      <AgentGone
        title="This agent isn't available"
        detail="It was archived, made private, or removed from this workspace. You can bring archived agents back from Archived in your account."
      />
    )
  if (!allowed || !compatibility)
    return (
      <AgentGone
        title="Thread unavailable"
        detail="This thread was deleted or isn't shared with you."
      />
    )
  const thread = bundle?.threads.find(
    (item) => item.conversationId === conversationId,
  )
  const movedAway = moves?.movedToComputer ?? null
  const canSend = !compatibility.compatibility.readOnly && !thread?.archivedAt && !movedAway && !needsModel
  const earlierPart = moves?.importId ? { kind: 'import' as const, id: moves.importId } : moves?.earlier ? { kind: 'computer' as const, id: moves.earlier.copyId } : null
  const searchAuthor = (match: ThreadSearchMatch) =>
    match.authorName ??
    (match.role === 'assistant'
      ? agent.name
      : match.authorPrincipalId === room?.currentPrincipalId
        ? 'You'
        : (room?.participants
            .find((person) => person.principalId === match.authorPrincipalId)
            ?.displayName?.trim() ?? 'Member'))
  async function command(run: () => Promise<unknown>, leave = false) {
    if (busy) return
    setBusy(true)
    try {
      await run()
      if (leave && getRequestWorkspaceId() === workspaceId)
        router.replace('/(tabs)/agents')
    } catch (reason) {
      setError(
        errorText(reason, 'Unable to update thread.'),
      )
    } finally {
      setBusy(false)
    }
  }
  // A Workspace agent's thread is shared: anyone in the workspace reads it, and replying joins it.
  const shared = room?.audience?.kind === 'workspace'
  const me = room?.participants.find((person) => person.principalId === room.currentPrincipalId && person.status === 'active')
  const people = new Map((room?.participants ?? [])
    .filter((person) => person.principalType === 'human')
    .map((person) => [person.principalId, { name: person.displayName, photoUrl: person.photoUrl }]))
  const starterName = shared && room?.audience?.kind === 'workspace' && room.audience.startedByPrincipalId
    ? people.get(room.audience.startedByPrincipalId)?.name
    : undefined
  const joinNotice = shared && room && !me
    ? `${starterName ? `${starterName} started this thread.` : 'Someone in the workspace started this thread.'} Reply to join it.`
    : undefined
  const picture = <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={30} />
  /** This same page shows the other thread, so going back still leads to the list. */
  const switchTo = (id: string, title?: string) => {
    keepTitle(id, { title: agent.name, subtitle: title && title !== agent.name ? title : undefined, picture })
    router.setParams({ id, search: undefined })
  }
  const startThread = () => {
    // The empty thread is there at once, and can be written in when it has been made.
    setStarting(true)
    void openAgentThread(workspaceId, agentId, true).then((made) => {
      if (made && getRequestWorkspaceId() === workspaceId) {
        fresh = { id: made.conversationId, agent }
        switchTo(made.conversationId, 'New thread')
      }
      else setStarting(false)
    }).catch(() => {
      setStarting(false)
      Alert.alert('Could not start a thread', 'Try again in a moment.')
    })
  }
  const openPage = () => router.push({ pathname: '/agent/[id]', params: { id: agentId, thread: conversationId } })
  const openComputer = () => {
    if (computer?.status === 'ready') setScreenOpen(true)
    else router.push({ pathname: '/agent/[id]', params: { id: agentId, thread: conversationId, section: 'computer' } })
  }
  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingBottom: insets.bottom }}>
      <ConversationHeader
        title={agent.name}
        subtitle={starting ? 'New thread' : thread?.title && thread.title !== agent.name ? thread.title : undefined}
        avatar={picture}
        id={conversationId}
        menu={(close) => (
          <AgentPillMenu
            agent={agent} threads={bundle?.threads ?? []} activity={activity} currentId={conversationId}
            onAgent={() => close(openPage)}
            onOpen={(id) => close(() => { if (id !== conversationId) switchTo(id, bundle?.threads.find((item) => item.conversationId === id)?.title) })}
            onNew={() => close(startThread)}
          />
        )}
      >
        {computer ? (
          <Stack.Toolbar.Button icon="desktopcomputer" accessibilityLabel={`${agent.name}’s computer`} onPress={openComputer} />
        ) : null}
      </ConversationHeader>
      {starting ? <FreshAgentThread agent={agent} theme={theme} dark={isDark} /> : (
        <AgentThreadView
          agent={agent}
          messages={loaded?.messages ?? []}
          paging={loaded?.paging}
          pageActions={pageActions}
          target={target}
          theme={theme}
          dark={isDark}
          userId={user.id}
          actions={actions}
          canSend={canSend}
          error={
            error ||
            (compatibility.compatibility.readOnly
              ? compatibility.compatibility.message
              : undefined)
          }
          colleagues={colleagues}
          mentionable={mentionable}
          people={people}
          currentPrincipalId={room?.currentPrincipalId}
          notice={joinNotice}
          room={threadRoom}
          attachments={attachments}
          dictation={dictation}
          draftRef={addToDraft}
          onSend={async (message, nonce, mentioned) => {
            // Agents @mentioned from "Add to this thread" join it first, so they answer here.
            await Promise.all(mentioned.filter((item) => !item.inThread)
              .map((item) => addRoomParticipant(conversationId, item.principalId)))
            await sendAgentMessage(workspaceId, conversationId, message, nonce, mentioned.map((item) => item.principalId))
          }}
          onStop={(id) => stopAgentReply(workspaceId, conversationId, id)}
          queueScope={`${workspaceId}:${conversationId}`}
          foldWork={uiSettings.collapseAgentWork !== false}
          lines={lines}
          earlier={earlierPart ? (
            <EarlierThread workspaceId={workspaceId} agent={agent} userId={user.id} theme={theme} dark={isDark} last={earlierPart}
              after={moves?.earlier ? movedToCloudText(moves.earlier.folderName) : undefined} />
          ) : undefined}
          place={(replying) => <ThreadPlaceChip place={place} agentName={agent.name} workspaceId={workspaceId} busy={replying} />}
          footer={movedAway ? <MovedToComputerBar workspaceId={workspaceId} moved={movedAway} />
            : needsModel ? <NeedsModelBar agent={agent} onChoose={() => router.push({ pathname: '/agent/[id]', params: { id: agentId, thread: conversationId, section: 'model' } })} /> : undefined}
        />
      )}
      <ThreadSearchSheet
        open={searching}
        onClose={() => setSearching(false)}
        search={search}
        authorOf={searchAuthor}
        onOpenResult={(id) => void openMessage(id)}
      />
      {screenOpen && computer ? <AgentComputerScreen computer={computer} agent={agent} onClose={() => setScreenOpen(false)} /> : null}
    </View>
  )
}

export function AgentDirectoryScreen({ sidebar }: { sidebar?: SidebarList } = {}) {
  const { activeWorkspaceId } = useWorkspace()
  return (
    <ConnectedAgentDirectory
      key={activeWorkspaceId}
      workspaceId={activeWorkspaceId}
      sidebar={sidebar}
    />
  )
}

function ConnectedAgentDirectory({
  workspaceId,
  sidebar,
}: {
  workspaceId: string | null
  sidebar?: SidebarList
}) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const show = (conversationId: string) => {
    const href = `/dm/${conversationId}` as Href
    if (sidebar) sidebar.show(href)
    else router.push(href)
  }
  const { mode } = useMode()
  const [attempt, retry] = useState(0)
  const { agents: directory, canCreate, error: loadError } = useAgentDirectory(workspaceId, attempt, mode)
  const [openError, setError] = useState('')
  const [threadsAgent, setThreadsAgent] = useState<AgentRecord | null>(null)
  const error = loadError || openError
  if (error)
    return (
      <AgentState
        text={error}
        retry={() => {
          setError('')
          retry((value) => value + 1)
        }}
      />
    )
  if (directory === undefined) return <AgentLoading kind="directory" />
  if (!directory)
    return (
      <AgentState
        title="Can't show agents"
        text="You don't have access to this workspace's agents right now. Switch workspaces from your account, or try again."
        action="Open account"
        retry={() => router.push('/account')}
      />
    )
  if (!directory.length)
    return (
      <>
        {sidebar ? null : <TabToolbar>
          {canCreate ? (
            <Stack.Toolbar.Button icon="plus" accessibilityLabel="New agent" onPress={() => router.push('/agent-create')} />
          ) : null}
        </TabToolbar>}
        {mode === 'personal' ? (
          <AgentState title="Getting ready" text="Your Personal Chief is being set up. It shows up here in a moment." />
        ) : (
          <AgentState
            title="No agents yet"
            text="Agents shared with this workspace show up here."
            action="New agent"
            retry={canCreate ? () => router.push('/agent-create') : undefined}
          />
        )}
      </>
    )
  return (
    <>
      {sidebar ? null : <TabToolbar>
        {canCreate ? (
          <Stack.Toolbar.Button icon="plus" accessibilityLabel="New agent" onPress={() => router.push('/agent-create')} />
        ) : null}
      </TabToolbar>}
      <AgentDirectoryView
        agents={directory}
        workspaceId={workspaceId}
        theme={theme}
        dark={isDark}
        sidebar={sidebar}
        onThreads={setThreadsAgent}
        onProfile={(agent) => router.push({ pathname: '/agent/[id]', params: { id: agent.id } })}
        onOpen={(agent, conversationId) => {
          if (conversationId) show(conversationId)
          else if (workspaceId)
            void openAgentThread(workspaceId, agent.id)
              .then((result) => {
                if (result && getRequestWorkspaceId() === workspaceId)
                  show(result.conversationId)
              })
              .catch((reason) => setError(String(reason)))
        }}
      />
      {workspaceId && threadsAgent ? (
        <DirectoryThreadsSheet
          key={threadsAgent.id}
          workspaceId={workspaceId}
          agent={threadsAgent}
          onClose={() => setThreadsAgent(null)}
          onOpen={(conversationId) => {
            setThreadsAgent(null)
            show(conversationId)
          }}
          onError={(reason) => setError(String(reason))}
        />
      ) : null}
    </>
  )
}

/** An agent's threads, opened from the Agents tab without entering a thread first. */
function DirectoryThreadsSheet({
  workspaceId,
  agent,
  onClose,
  onOpen,
  onError,
}: {
  workspaceId: string
  agent: AgentRecord
  onClose: () => void
  onOpen: (conversationId: string) => void
  onError: (reason: unknown) => void
}) {
  const [bundle, setBundle] = useState<ThreadBundle | undefined>()
  const [activity, setActivity] = useState<ThreadActivity | undefined>()
  useEffect(() => {
    let active = true
    const guard =
      <T,>(setter: (value: T) => void) =>
      (value: T) => {
        if (active) setter(value)
      }
    const stop = watchAgentThreads(workspaceId, agent.id, guard(setBundle), guard(setActivity), guard(onError))
    return () => {
      active = false
      stop()
    }
    // onError is a fresh closure each render; the subscription only depends on the agent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, agent.id])
  return (
    <AgentThreadsSheet
      visible
      agent={agent}
      bundle={bundle}
      activity={activity}
      currentId=""
      onClose={onClose}
      onOpen={onOpen}
      onNewThread={() => {
        void openAgentThread(workspaceId, agent.id, true)
          .then((result) => {
            if (result && getRequestWorkspaceId() === workspaceId) onOpen(result.conversationId)
          })
          .catch(onError)
      }}
    />
  )
}
