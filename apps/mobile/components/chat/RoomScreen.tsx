/**
 * Shared room screen for DMs and channels — the mobile counterpart of web
 * `DirectMessageExperience`: persist-first sends (`addMessage` — the server
 * owns the agent turn), the same bubbles as an agent's thread, reactions, pins,
 * threads, participants and presence.
 *
 * Thread mode (`threadRootMessageId` set) renders the root message + its
 * replies with a follow toggle, mirroring the web thread panel.
 */
import { TranscriptSkeleton } from '../ui/Skeleton'
import { useHeaderHeight } from '@react-navigation/elements'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Share,
  View,
  type TextInput,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useComposerKeyboardVisible } from '../../hooks/useComposerKeyboardVisible'
import * as Clipboard from 'expo-clipboard'
import { hapticImpact, hapticNotify } from '../../lib/haptics'
import type { ConversationParticipant, ConversationPresence } from '@overlay/workspace-contracts'
import { useTheme } from '../../hooks/useTheme'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useAuth } from '../../contexts/AuthContext'
import {
  channelComposerPlaceholder,
  isOwnRoomMessage,
  LOCAL_MESSAGE_ID,
  resolveMentionTargets,
  withLocalMessages,
  type RoomMessageRecord,
} from '../../lib/roomMessages'
import { getComposerBottomInset } from '../../lib/keyboardLayout'
import {
  deleteRoomMessage,
  editRoomMessage,
  COLLABORATION_NATIVE_READY,
  markConversationNotificationsRead,
  reportRoomMessage,
  sendRoomMessage,
  sendRoomPresence,
  setMessageSaved,
  setRoomPinned,
  setRoomReaction,
  setThreadFollowed,
  updateRoomParticipantState,
  subscribeRoomState,
  subscribeRoomMessages,
} from '../../services/collaborationService'
import { NO_TRANSCRIPT_PAGING, type TranscriptPaging } from '../../lib/transcriptPaging'
import { billingRefusalCode } from '../../../../src/shared/chat/billing-refusal'
import { roomSearch, type ThreadSearchMatch } from '../../services/threadSearch'
import { answerAgentQuestion, decideAgentApproval } from '../../services/agentThreadService'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useAttachments } from '../../hooks/useAttachments'
import { useDictation } from '../../hooks/useDictation'
import { useReplyCounts } from '../../hooks/useReplyCounts'
import { insertMention, trailingMention } from '../../lib/agentMentions'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { messageText } from '../../lib/messageText'
import { outgoingMessage, type OutgoingMessage, type ReplyTarget } from '../../lib/outgoingMessage'
import { reactionsByMessage } from '../../lib/reactions'
import { chatTimeLabel, startsNewStretch } from '../../lib/replyBubbles'
import { messageLink } from '../../lib/messageLink'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { roomMessageActions, type RoomAction } from '../../lib/roomMessageActions'
import type { AgentActions } from '../agents/AgentThreadViews'
import { useOpenPlans } from '../billing/AppStorePlans'
import { MemberAvatar, OnlineMark } from '../identity/IdentityAvatar'
import { DropLine, DropList, DropRow } from '../motion/DropMenu'
import { showToast } from '../motion/Toast'
import { ConversationHeader } from '../navigation/nativeHeader'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { TimeLine, useReducedMotion, type Hold, type ReactionChip } from './bubbles'
import { FaceCluster, SymbolAvatar } from './ConversationRow'
import { MentionList } from './MentionList'
import { MessageCapsule } from './MessageCapsule'
import { WritingContext } from './cards'
import { ConversationGestures } from './MessageRow'
import { RoomMessageItem, type RoomAuthor } from './RoomMessageItem'
import { TranscriptList, type TranscriptTarget } from './TranscriptList'
import { ThreadSearchSheet } from './ThreadSearchSheet'
import { RoomConfirmDialog, type RoomConfirmation } from './RoomSheets'
import { FeatureGate } from '../ui/FeatureGate'

/** A message keeps its place in the list when the saved one replaces it. */
const messageKey = (message: RoomMessageRecord) => message.clientNonce ?? message.id

const PRESENCE_HEARTBEAT_MS = 25_000
const TYPING_THROTTLE_MS = 2_500

interface RoomState {
  title: string
  /** Oldest first: the loaded messages, and any still being sent. */
  messages: RoomMessageRecord[]
  /** The message a reply thread started from. */
  root: RoomMessageRecord | null
  paging: TranscriptPaging
  participants: ConversationParticipant[]
  currentPrincipalId: string
  presence: ConversationPresence[]
  reactions: Record<string, ReactionChip[]>
  pinnedIds: Set<string>
  savedIds: Set<string>
  loading: boolean
}

function participantMap(participants: ConversationParticipant[]): Map<string, ConversationParticipant> {
  return new Map(participants.map((participant) => [participant.principalId, participant]))
}

function authorName(message: RoomMessageRecord, participants: Map<string, ConversationParticipant>): string {
  return message.importedAuthorName?.trim()
    || participants.get(message.authorPrincipalId ?? '')?.displayName?.trim()
    || (message.authorKind === 'human' ? 'Member' : 'Agent')
}

type RoomScreenProps = {
  conversationId: string
  conversationType: 'dm' | 'channel'
  threadRootMessageId?: string
  /** Opened once the room has loaded, for a search result in a reply thread. */
  openMessageId?: string
}

/** Starts again for another room, thread or workspace, so nothing from the last one shows. Signing in restarts the app's tree. */
export function RoomScreen(props: RoomScreenProps): React.ReactElement {
  const { activeWorkspaceId } = useWorkspace()
  return <RoomScreenOwner key={`${activeWorkspaceId}:${props.conversationId}:${props.threadRootMessageId ?? ''}`} {...props} />
}

function RoomScreenOwner({
  conversationId,
  conversationType,
  threadRootMessageId,
  openMessageId,
}: RoomScreenProps): React.ReactElement {
  const { theme, isDark } = useTheme()
  const { user } = useAuth()
  const reducedMotion = useReducedMotion()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const keyboardVisible = useComposerKeyboardVisible()
  const router = useRouter()
  const { capabilities, isFeatureEnabled, uiSettings } = useAppSession()
  const { activeWorkspaceId } = useWorkspace()
  const nativeReady = useNativeDataReady()
  const [accessDenied, setAccessDenied] = useState(false)
  const transcript = useRef<ReturnType<typeof subscribeRoomMessages> | null>(null)
  const [pageActions] = useState(() => ({
    loadOlder: () => transcript.current?.loadOlder(),
    loadNewer: () => transcript.current?.loadNewer(),
    showLatest: () => transcript.current?.showLatest(),
    keepPages: (near: ReadonlySet<number>) => transcript.current?.keepPages(near),
  }))

  const [state, setState] = useState<RoomState>({
    title: '',
    messages: [],
    root: null,
    paging: NO_TRANSCRIPT_PAGING,
    participants: [],
    currentPrincipalId: '',
    presence: [],
    reactions: {},
    pinnedIds: new Set(),
    savedIds: new Set(),
    loading: true,
  })
  const [following, setFollowing] = useState(false)
  /** Goes up with each message sent from here, which takes the reader to the newest messages. */
  const [sentCount, setSentCount] = useState(0)

  // Composer state
  const [input, setInput] = useState('')
  const attachments = useAttachments(activeWorkspaceId)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const openPlans = useOpenPlans()
  const dictation = useDictation({
    workspaceId: activeWorkspaceId,
    onText: useCallback((text: string) => {
      setInput((current) => current.trim() ? `${current.trimEnd()} ${text}` : text)
      setTimeout(() => inputRef.current?.focus(), 60)
    }, []),
    onPlans: useCallback(() => openPlans(activeWorkspaceId), [activeWorkspaceId, openPlans]),
  })

  // Editing state
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)

  // Sheet state
  const [searchOpen, setSearchOpen] = useState(false)
  // The room's own page comes back here to search, or to show a pinned message.
  const { search: searchRequest, message: linkedMessageId } = useLocalSearchParams<{ search?: string; message?: string }>()
  const [searchSeen, setSearchSeen] = useState(searchRequest)
  if (searchRequest !== searchSeen) {
    setSearchSeen(searchRequest)
    if (searchRequest) setSearchOpen(true)
  }
  const [target, setTarget] = useState<TranscriptTarget | null>(null)
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)

  const [sessionId] = useState(() => `mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
  const lastTypingSentAt = useRef(0)
  const inputRef = useRef<TextInput | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const isThread = Boolean(threadRootMessageId)

  // ── Loading ────────────────────────────────────────────────────────────────

  useFocusEffect(
    useCallback(() => {
      if (!nativeReady || !activeWorkspaceId) return
      let active = true
      setAccessDenied(false)
      setState((current) => ({ ...current, messages: [], root: null, paging: NO_TRANSCRIPT_PAGING, participants: [], presence: [], reactions: {}, pinnedIds: new Set(), savedIds: new Set(), loading: true }))
      const stopState = subscribeRoomState(conversationId, value => {
        if (!active) return
        setAccessDenied(value === null)
        setState(current => ({ ...current,
          participants: value?.participants ?? [], currentPrincipalId: value?.currentPrincipalId ?? '',
          presence: (value?.presence ?? []).map(row => row.typing && row.typingExpiresAt && row.typingExpiresAt < Date.now() ? { ...row, typing: false } : row),
          reactions: reactionsByMessage(value?.reactions ?? []),
          pinnedIds: new Set(value?.pins.map(pin => pin.messageId) ?? []),
          savedIds: new Set(value?.saved.map(row => row.messageId) ?? []),
          ...(value === null ? { messages: [], root: null, paging: NO_TRANSCRIPT_PAGING, loading: false } : {}),
        }))
        setFollowing(Boolean(value?.follows.some(row => row.threadRootMessageId === threadRootMessageId)))
      })
      const messages = subscribeRoomMessages(conversationId, { threadRootMessageId }, page => {
        if (!active) return
        if (!page) {
          setAccessDenied(true)
          setState(current => ({ ...current, messages: [], root: null, paging: NO_TRANSCRIPT_PAGING, loading: false }))
          return
        }
        setAccessDenied(false)
        setState(current => ({ ...current, title: page.title || current.title, root: page.root, paging: page.paging,
          messages: withLocalMessages(page.messages, current.messages), loading: false }))
      })
      transcript.current = messages
      void markConversationNotificationsRead(conversationId).catch(() => undefined)
      void updateRoomParticipantState(conversationId, { markRead: true }).catch(() => undefined)
      return () => {
        active = false; stopState(); messages.stop()
        if (transcript.current === messages) transcript.current = null
      }
    }, [nativeReady, activeWorkspaceId, conversationId, threadRootMessageId]),
  )

  // Presence heartbeat while the room is open.
  useFocusEffect(
    useCallback(() => {
      if (!nativeReady || !activeWorkspaceId) return
      const beat = () =>
        void sendRoomPresence(conversationId, {
          status: 'online',
          sessionId,
        }).catch(() => undefined)
      beat()
      const interval = setInterval(beat, PRESENCE_HEARTBEAT_MS)
      return () => {
        clearInterval(interval)
        void sendRoomPresence(conversationId, {
          status: 'away',
          sessionId,
        }).catch(() => undefined)
      }
    }, [conversationId, nativeReady, activeWorkspaceId, sessionId]),
  )

  // ── Derived views ──────────────────────────────────────────────────────────

  const participantsById = useMemo(() => participantMap(state.participants), [state.participants])
  const activeParticipants = useMemo(
    () => state.participants.filter((participant) => participant.status === 'active'),
    [state.participants],
  )

  const onlinePrincipalIds = useMemo(() => {
    const set = new Set<string>()
    for (const presence of state.presence) {
      if (presence.status === 'online') set.add(presence.principalId)
    }
    return set
  }, [state.presence])

  const typingNames = useMemo(() => {
    const names: string[] = []
    for (const presence of state.presence) {
      if (!presence.typing || presence.principalId === state.currentPrincipalId) continue
      const participant = participantsById.get(presence.principalId)
      names.push(participant?.displayName?.trim() || 'Someone')
    }
    return names
  }, [state.presence, state.currentPrincipalId, participantsById])

  const { agents: directory } = useAgentDirectory(nativeReady ? activeWorkspaceId : null)
  const agentsById = useMemo(() => new Map((directory ?? []).map((agent) => [agent.principalId, agent])), [directory])
  // One object for each person, so a row draws again only when its own message changes.
  const authors = useMemo(() => new Map<string, RoomAuthor>(state.participants.map((participant) => [participant.principalId, {
    name: participant.displayName?.trim() || 'Member',
    photoUrl: participant.photoUrl,
    agent: agentsById.get(participant.principalId),
  }])), [agentsById, state.participants])
  const messageIds = useMemo(() => state.messages.map((message) => message.id), [state.messages])
  const replyCounts = useReplyCounts(nativeReady && !isThread ? activeWorkspaceId : null, conversationId, messageIds)
  const agentActions = useMemo<AgentActions>(() => ({
    approval: (request, approved) => decideAgentApproval(activeWorkspaceId ?? '', conversationId, user?.id ?? '', request, approved),
    answer: (request, text) => answerAgentQuestion(activeWorkspaceId ?? '', conversationId, user?.id ?? '', request, text),
  }), [activeWorkspaceId, conversationId, user?.id])

  const displayRecords = state.messages
  const liveIds = useMemo(
    () => new Set(displayRecords.filter((message) => message.status === 'generating').map(messageKey)),
    [displayRecords],
  )

  const headerSubtitle = useMemo(() => {
    if (typingNames.length === 1) return `${typingNames[0]} is typing…`
    if (typingNames.length > 1) return `${typingNames.length} people typing…`
    const othersOnline = activeParticipants.filter(
      (participant) =>
        participant.principalId !== state.currentPrincipalId &&
        onlinePrincipalIds.has(participant.principalId),
    ).length
    if (conversationType === 'dm' && othersOnline > 0) return 'Online'
    if (conversationType === 'channel') {
      return `${activeParticipants.length} member${activeParticipants.length === 1 ? '' : 's'}`
    }
    return undefined
  }, [typingNames, activeParticipants, onlinePrincipalIds, state.currentPrincipalId, conversationType])

  // ── Composer handlers ──────────────────────────────────────────────────────

  const handleInputChange = useCallback(
    (value: string) => {
      setInput(value)
      const now = Date.now()
      if (COLLABORATION_NATIVE_READY && now - lastTypingSentAt.current > TYPING_THROTTLE_MS) {
        lastTypingSentAt.current = now
        void sendRoomPresence(conversationId, {
          status: 'online',
          typing: Boolean(value.trim()),
          sessionId,
        }).catch(() => undefined)
      }
    },
    [conversationId, sessionId],
  )
  /** Lets an agent's suggested answers fill the message box, but not over a message being edited. */
  const writing = useMemo(() => editingMessageId ? null : { text: input, write: handleInputChange }, [editingMessageId, input, handleInputChange])

  const setItems = attachments.setItems
  const resetComposer = useCallback(() => {
    setInput('')
    setItems([])
    setReply(null)
    setEditingMessageId(null)
  }, [setItems])
  /** What each message on its way holds, so trying again sends exactly the same thing. */
  const outgoing = useRef(new Map<string, OutgoingMessage>())
  /** Sends a message. False when the workspace's plan or balance refused it, so nothing was saved. */
  const deliver = useCallback(async (record: RoomMessageRecord): Promise<boolean> => {
    const nonce = record.clientNonce!
    const message = outgoing.current.get(nonce)
    if (!message) return true
    const mark = (delivery: RoomMessageRecord['delivery']) => setState((current) => ({
      ...current,
      messages: current.messages.map((item) => item.clientNonce === nonce ? { ...item, delivery } : item),
    }))
    mark('sending')
    try {
      await sendRoomMessage({
        ...message,
        conversationId,
        turnId: record.turnId!,
        clientNonce: nonce,
        mentionedPrincipalIds: resolveMentionTargets(message.content, activeParticipants),
        memoryEnabled: true,
        threadRootMessageId,
      })
      outgoing.current.delete(nonce)
      mark(undefined)
    } catch (reason) {
      if (billingRefusalCode(reason)) {
        mark('failed')
        Alert.alert('Message not sent', reason instanceof Error ? reason.message : undefined)
        return false
      }
      mark('failed')
    }
    return true
  }, [activeParticipants, conversationId, threadRootMessageId])

  const handleSend = useCallback(async () => {
    const text = input.trim()
    if (editingMessageId) {
      // The composer doubles as the edit field, as on the web.
      if (!text) return
      const targetId = editingMessageId
      resetComposer()
      try {
        await editRoomMessage(conversationId, targetId, text)
      } catch {
        setEditingMessageId(targetId)
        setInput(text)
        Alert.alert('Could not edit the message', 'Try again in a moment.')
      }
      return
    }
    const message = outgoingMessage(input, attachments.items, reply)
    if (!message.content && !message.parts?.length) return
    const clientNonce = `nonce-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const record: RoomMessageRecord = {
      id: `${LOCAL_MESSAGE_ID}${clientNonce}`,
      turnId: `human_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      authorKind: 'human',
      authorPrincipalId: state.currentPrincipalId,
      content: message.content,
      parts: message.parts as RoomMessageRecord['parts'],
      createdAt: Math.max(Date.now(), (state.messages.at(-1)?.createdAt ?? 0) + 1),
      clientNonce,
      delivery: 'sending',
      threadRootMessageId,
      replyToTurnId: message.replyToTurnId,
      replySnippet: message.replySnippet,
      attachedFileIds: message.includedItems?.map((item) => item.id),
    }
    outgoing.current.set(clientNonce, message)
    setState((current) => ({ ...current, messages: [...current.messages, record] }))
    setSentCount((count) => count + 1)
    const draft = { items: attachments.items, reply }
    resetComposer()
    if (await deliver(record)) return
    // Refused: it leaves the thread and goes back in the box, unless something new was written meanwhile.
    outgoing.current.delete(clientNonce)
    setState((current) => ({ ...current, messages: current.messages.filter((item) => item.clientNonce !== clientNonce) }))
    setInput((current) => current || input)
    setItems((current) => current.length ? current : draft.items)
    setReply((current) => current ?? draft.reply)
  }, [attachments.items, conversationId, deliver, editingMessageId, input, reply, resetComposer, setItems, state.currentPrincipalId, state.messages, threadRootMessageId])

  // ── Message actions ────────────────────────────────────────────────────────

  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!COLLABORATION_NATIVE_READY) return
      const current = state.reactions[messageId]?.find((reaction) => reaction.emoji === emoji)
      const enabled = !(current?.reactedByCurrentPrincipal ?? false)
      void setRoomReaction(conversationId, messageId, emoji, enabled)
        .then((reactions) => {
          if (!mountedRef.current) return
          setState((prev) => ({ ...prev, reactions: reactionsByMessage(reactions) }))
        })
        .catch(() => undefined)
      hapticImpact()
    },
    [conversationId, state.reactions],
  )

  const handleTogglePin = useCallback(
    (messageId: string) => {
      if (!COLLABORATION_NATIVE_READY) return
      const pinned = !state.pinnedIds.has(messageId)
      setState((prev) => {
        const next = new Set(prev.pinnedIds)
        if (pinned) next.add(messageId)
        else next.delete(messageId)
        return { ...prev, pinnedIds: next }
      })
      void setRoomPinned(conversationId, messageId, pinned).catch(() => undefined)
    },
    [conversationId, state.pinnedIds],
  )

  const handleToggleSaved = useCallback(
    (messageId: string) => {
      if (!COLLABORATION_NATIVE_READY) return
      const saved = !state.savedIds.has(messageId)
      setState((prev) => {
        const next = new Set(prev.savedIds)
        if (saved) next.add(messageId)
        else next.delete(messageId)
        return { ...prev, savedIds: next }
      })
      void setMessageSaved(conversationId, messageId, saved).catch(() => undefined)
    },
    [conversationId, state.savedIds],
  )

  const handleDeleteMessage = useCallback(
    (messageId: string) => {
      if (!COLLABORATION_NATIVE_READY) return
      setConfirmation({
        title: 'Delete this message?',
        message: 'It will be removed for everyone.',
        label: 'Delete message',
        destructive: true,
        run: () => {
          void deleteRoomMessage(conversationId, messageId)
            .catch(() => Alert.alert('Could not delete the message', 'Try again in a moment.'))
        },
      })
    },
    [conversationId],
  )

  const handleReportMessage = useCallback(
    (message: RoomMessageRecord) => {
      setConfirmation({
        title: 'Report this message?',
        message: 'Workspace admins will review it.',
        label: 'Report message',
        destructive: true,
        run: () => {
          void reportRoomMessage(conversationId, { messageId: message.id, reason: 'inappropriate' })
            .then(() => hapticNotify())
            .catch(() => Alert.alert('Could not report the message', 'Try again in a moment.'))
        },
      })
    },
    [conversationId],
  )

  const focusComposer = () => { setTimeout(() => inputRef.current?.focus(), 60) }
  const startEdit = (message: RoomMessageRecord) => {
    setReply(null)
    setItems([])
    setEditingMessageId(message.id)
    setInput(messageText(message))
    focusComposer()
  }
  const startReply = (message: RoomMessageRecord) => {
    setEditingMessageId(null)
    setReply({
      turnId: message.turnId ?? message.id,
      snippet: messageText(message).replace(/\s+/g, ' ').slice(0, 140) || 'Photo',
      author: isOwnRoomMessage(message, state.currentPrincipalId) ? 'yourself' : authorName(message, participantsById),
    })
    focusComposer()
  }

  const openThread = useCallback(
    (messageId: string) => {
      router.push({
        pathname: '/thread/[id]',
        params: { id: messageId, conversation: conversationId, type: conversationType },
      })
    },
    [router, conversationId, conversationType],
  )

  const openMessage = useCallback(async (messageId: string) => {
    const opened = transcript.current
    try {
      const place = await opened?.openMessage(messageId)
      if (!mountedRef.current || transcript.current !== opened || place === undefined) return
      if (!place) Alert.alert('Message unavailable', 'It may have been deleted.')
      else if (place.threadRootMessageId === (threadRootMessageId ?? null)) setTarget({ id: messageId })
      else if (place.threadRootMessageId) {
        router.push({
          pathname: '/thread/[id]',
          params: { id: place.threadRootMessageId, conversation: conversationId, type: conversationType, message: messageId },
        })
      }
    } catch {
      if (mountedRef.current && transcript.current === opened) Alert.alert('Could not open the message', 'Try again in a moment.')
    }
  }, [conversationId, conversationType, router, threadRootMessageId])
  const openedMessageId = useRef<string | null>(null)
  const wantedMessageId = openMessageId ?? linkedMessageId
  useEffect(() => {
    if (!wantedMessageId || state.loading || openedMessageId.current === wantedMessageId) return
    openedMessageId.current = wantedMessageId
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Opens a linked message once; state changes only after the server answers.
    void openMessage(wantedMessageId)
  }, [openMessage, wantedMessageId, state.loading])
  const search = useMemo(() => roomSearch(activeWorkspaceId ?? '', conversationId), [activeWorkspaceId, conversationId])
  const searchAuthor = useCallback((match: ThreadSearchMatch) => match.authorName
    ?? (match.authorPrincipalId === state.currentPrincipalId ? 'You'
      : participantsById.get(match.authorPrincipalId ?? '')?.displayName?.trim())
    ?? (match.role === 'assistant' ? 'Agent' : 'Member'), [participantsById, state.currentPrincipalId])

  const handleToggleFollow = useCallback(() => {
    if (!COLLABORATION_NATIVE_READY || !threadRootMessageId) return
    const next = !following
    setFollowing(next)
    void setThreadFollowed(conversationId, threadRootMessageId, next).catch(() => {
      if (mountedRef.current) setFollowing(!next)
    })
  }, [conversationId, threadRootMessageId, following])

  // ── Render ─────────────────────────────────────────────────────────────────

  if (accessDenied) return <FeatureGate title="Room unavailable" description="You no longer have access to this conversation." />

  if (!capabilities.chat) {
    return <FeatureGate title="Chat is turned off" />
  }
  if (conversationType === 'channel' && !isFeatureEnabled('channels')) {
    return <FeatureGate title="Channels are turned off" />
  }
  if (conversationType === 'dm' && !isFeatureEnabled('collaborativeChats')) {
    return <FeatureGate title="Direct messages are turned off" />
  }

  const group = conversationType === 'channel' || activeParticipants.length > 2
  const others = activeParticipants.filter((participant) => participant.principalId !== state.currentPrincipalId)
  const sameRun = (before: RoomMessageRecord | undefined, after: RoomMessageRecord | undefined) => Boolean(before && after
    && !before.deletedAt && !after.deletedAt && before.authorKind === after.authorKind
    && before.authorPrincipalId === after.authorPrincipalId && before.importedAuthorName === after.importedAuthorName
    && before.id !== state.paging.gapAfterId && !startsNewStretch(before.createdAt, after.createdAt))
  const showTurn = (turnId: string) => {
    const found = displayRecords.find((message) => message.turnId === turnId || message.id === turnId)
    if (found) setTarget({ id: found.id })
  }
  const runAction = (message: RoomMessageRecord, action: RoomAction) => {
    if (action === 'thread') openThread(message.id)
    else if (action === 'reply') startReply(message)
    else if (action === 'pin') handleTogglePin(message.id)
    else if (action === 'save') handleToggleSaved(message.id)
    else if (action === 'copy') {
      void Clipboard.setStringAsync(messageText(message))
      showToast({ text: 'Copied', icon: 'doc.on.doc' })
    }
    else if (action === 'link') {
      if (!activeWorkspaceId) return
      void Clipboard.setStringAsync(messageLink(AUTH_BASE_URL, { workspaceId: activeWorkspaceId, conversationId, messageId: message.id, channel: conversationType === 'channel' }))
      showToast({ text: 'Link copied', icon: 'link' })
    }
    else if (action === 'share') void Share.share({ message: messageText(message) }).catch(() => undefined)
    else if (action === 'retry') void deliver(message)
    else if (action === 'edit') startEdit(message)
    else if (action === 'delete') handleDeleteMessage(message.id)
    else if (action === 'report') handleReportMessage(message)
    else if (action === 'unread') {
      void updateRoomParticipantState(conversationId, { markUnread: true }).catch(() => undefined)
      router.back()
    }
  }
  const holdFor = (message: RoomMessageRecord): Hold => ({
    groups: () => roomMessageActions({
      mine: Boolean(message.delivery) || isOwnRoomMessage(message, state.currentPrincipalId),
      failed: message.delivery === 'failed',
      inThread: isThread,
      pinned: state.pinnedIds.has(message.id),
      saved: state.savedIds.has(message.id),
      hasText: Boolean(messageText(message)),
      run: (action) => runAction(message, action),
    }),
    onReact: message.delivery ? undefined : (emoji) => handleToggleReaction(message.id, emoji),
  })
  const messageItem = (message: RoomMessageRecord, place: { first: boolean; last: boolean }) => (
    <RoomMessageItem
      message={message}
      mine={Boolean(message.delivery) || isOwnRoomMessage(message, state.currentPrincipalId)}
      author={(message.importedAuthorName ? undefined : authors.get(message.authorPrincipalId ?? '')) ?? { name: authorName(message, participantsById) }}
      group={group}
      first={place.first}
      last={place.last}
      reactions={state.reactions[message.id]}
      replyCount={replyCounts.get(message.id)}
      pinned={state.pinnedIds.has(message.id)}
      userId={user?.id ?? ''}
      workspaceId={activeWorkspaceId}
      actions={agentActions}
      foldWork={uiSettings.collapseAgentWork !== false}
      reducedMotion={reducedMotion}
      holdFor={holdFor}
      onReply={startReply}
      onToggleReaction={handleToggleReaction}
      onOpenThread={openThread}
      onRetry={(item) => void deliver(item)}
      onShowTurn={showTurn}
      theme={theme}
      dark={isDark}
    />
  )
  const renderRow = (item: RoomMessageRecord, index: number) => {
    const previous = displayRecords[index - 1]
    const together = sameRun(previous, item)
    const stretch = startsNewStretch(previous?.createdAt, item.createdAt)
    return (
      <View style={{ paddingTop: stretch ? 0 : together ? 4 : 14 }}>
        {stretch ? <TimeLine label={chatTimeLabel(item.createdAt)} theme={theme} /> : null}
        {messageItem(item, { first: !together, last: !sameRun(item, displayRecords[index + 1]) })}
      </View>
    )
  }

  const mentionQuery = editingMessageId ? null : trailingMention(input)
  const mentionRows = mentionQuery === null ? [] : others
    .filter((participant) => participant.displayName.toLowerCase().includes(mentionQuery.toLowerCase()))
    .slice(0, 6)
    .map((participant) => {
      const agent = agentsById.get(participant.principalId)
      return {
        id: participant.principalId,
        name: participant.displayName,
        detail: participant.principalType === 'agent' ? 'Agent' : onlinePrincipalIds.has(participant.principalId) ? 'Online' : 'Member',
        avatar: agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={26} />
          : <MemberAvatar name={participant.displayName} photoUrl={participant.photoUrl} size={26} />,
        onPick: () => setInput((current) => insertMention(current, participant.displayName)),
      }
    })
  const title = isThread ? 'Thread' : conversationType === 'channel' ? '#' + state.title.replace(/^#/, '') : state.title || 'Direct message'
  const peer = !isThread && conversationType === 'dm' && others.length === 1 ? others[0]! : null
  const face = (person: ConversationParticipant, size: number) => {
    const agent = agentsById.get(person.principalId)
    return agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={size} /> : <OnlineMark online={onlinePrincipalIds.has(person.principalId)} size={size}><MemberAvatar name={person.displayName} photoUrl={person.photoUrl} size={size} /></OnlineMark>
  }
  const me = activeParticipants.find((participant) => participant.principalId === state.currentPrincipalId)
  const muted = me?.notificationLevel === 'muted'
  const setMuted = (off: boolean) => void updateRoomParticipantState(conversationId, { notificationLevel: off ? 'muted' : 'all' })
    .then(() => showToast({ text: off ? 'Notifications are off' : 'Notifications are on', icon: off ? 'bell.slash' : 'bell' }))
    .catch(() => Alert.alert('Could not change notifications', 'Try again in a moment.'))
  const openPage = () => {
    router.push({ pathname: '/room/[id]', params: { id: conversationId, type: conversationType, title: state.title } })
  }

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <ConversationHeader
        title={title}
        subtitle={isThread ? undefined : headerSubtitle}
        id={isThread ? undefined : conversationId}
        avatar={isThread || !others.length && conversationType === 'dm' ? undefined
          : conversationType === 'channel' ? <SymbolAvatar symbol="number" size={30} />
            : others.length > 1 ? <FaceCluster size={30} faces={others.map((person) => face(person, 15))} /> : face(others[0]!, 30)}
        menu={isThread || state.loading ? undefined : (close) => (
          <>
            <DropList>
              {others.map((person) => {
                const agent = agentsById.get(person.principalId)
                return (
                  <DropRow
                    key={person.principalId} picture={face(person, 36)} title={person.displayName}
                    detail={agent ? agentRoleLine(agent) ?? 'Agent' : onlinePrincipalIds.has(person.principalId) ? 'Online' : 'Member'}
                    onPress={agent ? () => close(() => router.push({ pathname: '/agent/[id]', params: { id: agent.id } })) : undefined}
                  />
                )
              })}
            </DropList>
            {others.length ? <DropLine /> : null}
            {me ? <DropRow icon={muted ? 'bell' : 'bell.slash'} title={muted ? 'Turn on notifications' : 'Turn off notifications'} onPress={() => close(() => setMuted(!muted))} /> : null}
            <DropRow icon="info.circle" title="Details" onPress={() => close(openPage)} />
          </>
        )}
      >
        {isThread ? (
          <Stack.Toolbar.Button
            icon={following ? 'bell.fill' : 'bell'}
            accessibilityLabel={following ? 'Stop following this thread' : 'Follow this thread'}
            onPress={handleToggleFollow}
          />
        ) : null}
      </ConversationHeader>

      <KeyboardAvoidingView
        style={styles.body}
        behavior={Platform.OS === 'ios' || Platform.OS === 'android' ? 'padding' : undefined}
        enabled={Platform.OS !== 'android' || keyboardVisible}
        keyboardVerticalOffset={headerHeight}
      >
        <View style={styles.transcriptRegion}>
          {state.loading && state.messages.length === 0 ? (
            <TranscriptSkeleton />
          ) : displayRecords.length === 0 && !state.root ? (
            <View style={styles.empty}>
              <T style={{ color: theme.foreground, fontSize: 24, fontFamily: 'GeistMedium', letterSpacing: -0.5, textAlign: 'center' }}>
                {isThread ? 'No replies yet' : title}
              </T>
              <T style={{ color: theme.muted, fontSize: 16, lineHeight: 23, textAlign: 'center' }}>
                {isThread ? 'Write the first one below.' : 'Say hello to get things started.'}
              </T>
            </View>
          ) : (
            <WritingContext value={writing}>
            <ConversationGestures>
            <TranscriptList
              rows={displayRecords}
              keyOf={messageKey}
              renderRow={renderRow}
              paging={state.paging}
              actions={pageActions}
              theme={theme}
              followKey={sentCount}
              target={target}
              keepMounted={liveIds}
              contentContainerStyle={styles.listContent}
              header={isThread && state.root ? (
                <View style={{ paddingTop: 14, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}>
                  {messageItem(state.root, { first: true, last: true })}
                </View>
              ) : null}
            />
            </ConversationGestures>
            </WritingContext>
          )}
        </View>

        <View style={{ paddingBottom: getComposerBottomInset(keyboardVisible, insets.bottom, 0, 0) }}>
          <MentionList rows={mentionRows} theme={theme} />
          <MessageCapsule
            value={input}
            onChangeText={handleInputChange}
            placeholder={isThread ? 'Reply' : conversationType === 'channel' ? channelComposerPlaceholder(state.title) : peer ? `Message ${peer.displayName}` : 'Message'}
            onSend={() => void handleSend()}
            attachments={editingMessageId ? undefined : attachments}
            dictation={dictation}
            reply={editingMessageId ? { label: 'Editing your message', text: 'Send to save it' }
              : reply ? { label: reply.author ? `Replying to ${reply.author}` : 'Replying', text: reply.snippet } : null}
            onClearReply={() => { if (editingMessageId) resetComposer(); else setReply(null) }}
            inputRef={inputRef}
          />
        </View>
      </KeyboardAvoidingView>

      <ThreadSearchSheet
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        search={search}
        authorOf={searchAuthor}
        onOpenResult={(id) => void openMessage(id)}
      />
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { flex: 1, minHeight: 0 },
  transcriptRegion: { flex: 1, minHeight: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 40 },
  listContent: { paddingHorizontal: 14, paddingBottom: 10 },
})
