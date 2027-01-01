import { NativeSegmented } from '../navigation/NativeSegmented'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { useHeaderHeight } from '@react-navigation/elements'
import { hapticSelect } from '../../lib/haptics'
import { Starters } from '../chat/Starters'
import { MessageCapsule } from '../chat/MessageCapsule'
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
  type TextInput,
} from 'react-native'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  X,
} from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import type {
  AgentComputer,
  AgentFiles,
  AgentRecord,
} from '../../services/agentThreadService'
import type { RoomMessageRecord } from '../../lib/roomMessages'
import { NO_TRANSCRIPT_PAGING, type TranscriptPaging } from '../../lib/transcriptPaging'
import { TranscriptList, type TranscriptTarget } from '../chat/TranscriptList'
import {
  TOOL_UI_DONE_STATES,
  buildAssistantVisualSegments,
  collectCreatedFileIds,
  describeToolCall,
  getDescriptiveToolLabel,
  planAssistantWorkCollapse,
  summarizeToolGroup,
  toolCallDescriptionText,
  workedForLabel,
  type AssistantVisualSegment,
  type ToolGroupItem,
} from '@overlay/chat-core'
import { AnsweredQuestions } from '../chat/AnsweredQuestions'
import { agentMessageProjection } from '../../lib/agentThread'
import { AgentQuestionCard } from './AgentQuestionCard'
import { AuthorName, Bubble, Delivery, LiveStatus, PlainText, ReactionRow, ReplyCount, ReplyQuote, ReplyText, SystemLine, TimeLine, WorkRow, WorkSteps, type Hold, type ReactionChip } from '../chat/bubbles'
import { ApprovalCard, FileCards, GeneratedCard, LinkedFile, MessageImage, WritingContext } from '../chat/cards'
import { ConversationGestures, MessageRow } from '../chat/MessageRow'
import type { MenuGroups } from '../motion/HoldMenu'
import { Fold } from '../motion/Fold'
import { liveLabel } from '../../lib/liveLabel'
import { liveSegments, thinkingIndex } from '../../lib/liveSegments'
import { SavedCards } from '../chat/SavedCard'
import { FOLDER_SAVES_PART, readFolderSaves } from '../../../../src/shared/agents/folder-saves'
import { UserMessageBody } from '../chat/UserMessageBody'
import { WaitingMessages } from '../chat/WaitingMessages'
import { useMessageQueue } from '../../hooks/useMessageQueue'
import { errorText } from '../../lib/errorText'
import { outgoingMessage, type Attachment, type OutgoingMessage, type ReplyTarget } from '../../lib/outgoingMessage'
import { LOCAL_MESSAGE_ID, withLocalMessages } from '../../lib/roomMessages'
import { messageText } from '../../lib/messageText'
import { useAttachments, type Attachments } from '../../hooks/useAttachments'
import { useDictation, type Dictation } from '../../hooks/useDictation'
import { chatTimeLabel, startsNewStretch } from '../../lib/replyBubbles'
import { AgentMentionList, insertMention, mentionedAgents, trailingMention, type MentionableAgent } from './AgentMentions'
import { AgentAvatar } from '../shell/AgentAvatar'
import { agentBubbleColors } from '../../lib/agentBubbleColors'
import { Button, IconButton, T } from '../shell/primitives'
import { WorkMarkdown } from '../work/WorkMarkdown'
import { ThreadProposals, type useThreadProposals } from '../work/ThreadProposals'
import { useAppSession } from '../../contexts/AppSessionContext'
import { agentModelName } from '../../lib/agentModelName'

export type AgentIdentity = Pick<
  AgentRecord,
  'id' | 'name' | 'agentRole' | 'isDefault' | 'avatarColor' | 'avatarShape'
>
export type AgentActions = {
  approval: (
    request: NonNullable<ReturnType<typeof agentMessageProjection>['approval']>,
    approved: boolean,
  ) => Promise<unknown>
  answer: (
    request: NonNullable<ReturnType<typeof agentMessageProjection>['question']>,
    text: string,
  ) => Promise<unknown>
}

/** What a conversation knows about its messages beyond their text, and what can be done with one. */
export type ThreadRoom = {
  workspaceId: string
  reactions: Readonly<Record<string, readonly ReactionChip[]>>
  replyCounts: ReadonlyMap<string, number>
  /** Tasks agents suggested, by the reply that did. */
  proposals: ReturnType<typeof useThreadProposals>
  onReact: (messageId: string, emoji: string) => void
  onThread: (messageId: string) => void
  onShare: (text: string) => void
  onCopy: (text: string) => void
  onCopyLink: (messageId: string) => void
  onSaveNote: (text: string) => void
  onMarkUnread: () => void
  onReport: (messageId: string) => void
  /** Goes to the message a reply answers. */
  onShowTurn: (turnId: string) => void
}

const messageKey = (message: RoomMessageRecord) => message.clientNonce ?? message.id
/** How long "Thinking" may stand in for a reply that has not started. */
const REPLY_GRACE_MS = 25_000

const NO_LINES: ReadonlyMap<string, string> = new Map()
/** The key of the line after the last message. */
export const END_LINE = 'end'
const NO_PAGE_ACTIONS = { loadOlder() {}, loadNewer() {}, showLatest() {}, keepPages() {} }

type ToolBlock = Extract<ReturnType<typeof agentMessageProjection>['blocks'][number], { kind: 'tool' }>

/**
 * One tool call, as the web app shows it: a quiet line saying what the call did
 * ("Searched memory for “launch”", "Read auth.ts", "Ran `npm test`"), with the
 * file or command in the foreground. No raw tool names, chevrons or JSON.
 */
function AgentToolRow({ block, theme }: { block: ToolBlock; theme: Theme }) {
  const failed = block.state === 'input-error' || block.state === 'output-error'
  const phase =
    block.state === 'output-denied'
      ? 'denied'
      : failed
        ? 'error'
        : TOOL_UI_DONE_STATES.has(block.state)
          ? 'complete'
          : 'running'
  const description = describeToolCall(block.name, block.toolInput, block.toolOutput, phase)
  const label = description ? toolCallDescriptionText(description) : getDescriptiveToolLabel(block.name, block.toolInput, phase)
  return (
    <View accessible accessibilityLabel={label} style={{ paddingVertical: 4, flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
      {description ? (
        <T numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, color: failed ? theme.chatAlertErrorText : theme.muted }}>
          {description.verb}
          {description.target ? (
            <T style={{ color: theme.foreground }}>
              {` ${description.target}`}
              {description.range ? <T style={{ color: theme.muted }}>{description.range}</T> : null}
            </T>
          ) : null}
          {description.detail ? ` ${description.detail}` : ''}
          {description.code ? (
            <T style={{ color: theme.foreground, fontFamily: 'Menlo', fontSize: 13 }}>{` ${description.code}`}</T>
          ) : null}
          {description.added !== undefined ? ` +${description.added}` : ''}
          {description.removed !== undefined ? ` −${description.removed}` : ''}
        </T>
      ) : (
        <T numberOfLines={2} style={{ flexShrink: 1, fontSize: 14, color: failed ? theme.chatAlertErrorText : theme.muted }}>
          {label}
        </T>
      )}
    </View>
  )
}

/**
 * A run of tool calls, as web's collapsed group: one quiet line ("14 tools
 * called") that opens to the calls in order. A run with one call shows that
 * call directly.
 */
function AgentToolGroup({ items, theme }: { items: ToolGroupItem[]; theme: Theme }) {
  const [open, setOpen] = useState(false)
  const summary = summarizeToolGroup(items)
  if (items.length === 1 && items[0]!.kind === 'tool') return <AgentToolRow block={items[0]!} theme={theme} />
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={summary.label}
        onPress={() => {
          hapticSelect()
          setOpen(!open)
        }}
        hitSlop={4}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, alignSelf: 'flex-start' }}
      >
        {/* A failed call is red on its own row only; the group's label stays neutral, as on web. */}
        <T style={{ fontSize: 14, color: theme.muted }}>{summary.label}</T>
        {open ? <ChevronDown size={14} color={theme.mutedLight} /> : <ChevronRight size={14} color={theme.mutedLight} />}
      </Pressable>
      <Fold open={open}>
        <View style={{ paddingLeft: 10, marginLeft: 2, borderLeftWidth: 1, borderLeftColor: theme.border, gap: 1 }}>
          {items.map((item, index) =>
            item.kind === 'tool' ? (
              <AgentToolRow key={`${item.key}:${index}`} block={item} theme={theme} />
            ) : item.text.trim() ? (
              <T key={`${item.key}:${index}`} numberOfLines={4} style={{ fontSize: 13, lineHeight: 18, color: theme.mutedLight, paddingVertical: 3 }}>
                {item.text.trim()}
              </T>
            ) : null,
          )}
        </View>
      </Fold>
    </View>
  )
}

/**
 * An agent's thinking: open while it thinks, following the newest line, then a closed "Thought" row that opens it again.
 * `shut` means the work around it is closing, so it keeps its look until it is out of sight.
 */
function Thinking({ text, live, shut, theme }: { text: string; live: boolean; shut: boolean; theme: Theme }) {
  const [showLive, setShowLive] = useState(live)
  const [opened, setOpened] = useState(false)
  const scroll = useRef<ScrollView>(null)
  if (!shut && showLive !== live) setShowLive(live)
  return (
    <View>
      {showLive ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: opened }}
          accessibilityLabel="Thought"
          onPress={() => {
            hapticSelect()
            setOpened(!opened)
          }}
          hitSlop={4}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, alignSelf: 'flex-start' }}
        >
          <T style={{ fontSize: 14, color: theme.muted }}>Thought</T>
          {opened ? <ChevronDown size={14} color={theme.mutedLight} /> : <ChevronRight size={14} color={theme.mutedLight} />}
        </Pressable>
      )}
      <Fold open={showLive || opened}>
        <ScrollView
          ref={scroll}
          nestedScrollEnabled
          style={{ maxHeight: 240 }}
          showsVerticalScrollIndicator={!showLive}
          onContentSizeChange={() => { if (showLive) scroll.current?.scrollToEnd({ animated: false }) }}
        >
          <WorkMarkdown text={text} theme={theme} />
        </ScrollView>
      </Fold>
    </View>
  )
}

function AgentQuestion({
  request,
  userId,
  theme,
  onAnswer,
}: {
  request: NonNullable<ReturnType<typeof agentMessageProjection>['question']>
  userId: string
  theme: Theme
  onAnswer: AgentActions['answer']
}) {
  return (
    <AgentQuestionCard
      question={request.question}
      canAnswer={userId === request.userId}
      theme={theme}
      onAnswer={(text) => onAnswer(request, text)}
    />
  )
}

/** One piece of an agent reply, in the order the agent produced it. */
const AgentSegment = memo(function AgentSegment({ segment, agent, theme, dark, hold, live = false, shut = false }: {
  /** The agent is thinking this right now. */
  live?: boolean
  /** The work it belongs to is folded away. */
  shut?: boolean
  agent: AgentIdentity
  segment: AssistantVisualSegment
  theme: Theme
  dark: boolean
  hold?: Hold
}) {
  if (segment.kind === 'text') {
    return segment.block.text ? <ReplyText text={segment.block.text} theme={theme} dark={dark} hold={hold} /> : null
  }
  if (segment.kind === 'file') {
    const { url, mediaType } = segment.block
    return !mediaType || mediaType.startsWith('image/') ? <MessageImage url={url} hold={hold} theme={theme} /> : <LinkedFile url={url} mediaType={mediaType} hold={hold} theme={theme} dark={dark} />
  }
  if (segment.kind === 'generated-ui') return <GeneratedCard part={segment.block.part} theme={theme} dark={dark} />
  if (segment.kind === 'question') return <AnsweredQuestions items={segment.block.items} theme={theme} mine={agentBubbleColors(agent, dark)} />
  if (segment.kind === 'tools') return <AgentToolGroup items={segment.items} theme={theme} />
  if (segment.kind === 'reasoning') {
    return segment.block.text.trim() ? <Thinking text={segment.block.text} live={live} shut={shut} theme={theme} /> : null
  }
  return null
})

const isWork = (segment: AssistantVisualSegment) => segment.kind === 'tools' || segment.kind === 'reasoning'

export const AgentReply = memo(function AgentReply({
  message,
  agent,
  theme,
  dark,
  userId,
  actions,
  reducedMotion,
  readOnly,
  foldWork = true,
  author,
  workspaceId,
  holdFor,
}: {
  workspaceId: string | null
  /** What holding a part of the reply offers. */
  holdFor?: (message: RoomMessageRecord) => Hold
  message: RoomMessageRecord
  agent: AgentIdentity
  /** The agent that wrote this reply, when it is not the thread's own agent. */
  author?: AgentIdentity
  theme: Theme
  dark: boolean
  userId: string
  actions: AgentActions
  reducedMotion?: boolean
  readOnly?: boolean
  /** Settled replies show only the final answer, with the work behind "Worked for…" (web `collapseAgentWork`). */
  foldWork?: boolean
}) {
  const projection = useMemo(() => agentMessageProjection(message), [message])
  const settled = message.status !== 'generating'
  const segments = useMemo(() => {
    const built = buildAssistantVisualSegments(projection.blocks)
    return settled ? built : liveSegments(built)
  }, [projection.blocks, settled])
  const collapse = useMemo(
    () => settled ? planAssistantWorkCollapse(segments, { foldTextBeforeLastWork: foldWork }) : null,
    [segments, settled, foldWork],
  )
  const collapsed = useMemo(() => new Set(collapse?.collapsedIndexes ?? []), [collapse])
  const [workOpen, setWorkOpen] = useState(false)
  const working =
    message.status === 'generating' &&
    !projection.approval &&
    !projection.question &&
    !projection.remoteRequest
  const guest = author && author.id !== agent.id ? author : undefined
  const writer = guest ?? agent
  // Thinking shows as it happens, even while other work is folded away.
  const thinking = working ? thinkingIndex(segments) : -1
  const hidden = (segment: AssistantVisualSegment, index: number) =>
    !workOpen && index !== thinking && (settled ? collapsed.has(index) : foldWork && isWork(segment))
  const steps = segments.some((segment, index) => isWork(segment) && index !== thinking)
  const created = useMemo(() => settled ? collectCreatedFileIds(projection.blocks) : [], [projection.blocks, settled])
  const saves = useMemo(() => readFolderSaves(message.parts?.find((part) => part.type === FOLDER_SAVES_PART)?.data), [message.parts])
  const hold = useMemo(() => settled ? holdFor?.(message) : undefined, [message, holdFor, settled])
  return (
    <View style={{ gap: 4 }}>
      {guest ? <AuthorName name={guest.name} theme={theme} /> : null}
      {collapse && collapse.collapsedIndexes.length ? (
        <WorkRow
          theme={theme}
          expanded={workOpen}
          onToggle={() => setWorkOpen(!workOpen)}
          label={workedForLabel(
            message.updatedAt && message.updatedAt > message.createdAt ? message.updatedAt - message.createdAt : null,
            collapse.collapsedToolCallCount,
          )}
        />
      ) : null}
      {segments.map((segment, index) => {
        const shut = hidden(segment, index)
        // Work folds open and shut. Words hidden with it have no fold of their own.
        if (shut && !isWork(segment)) return null
        const piece = <AgentSegment segment={segment} agent={agent} theme={theme} dark={dark} hold={hold} live={index === thinking} shut={shut} />
        const key = `${segment.kind}:${segment.originIndex}`
        return isWork(segment)
          ? <WorkSteps key={key} open={!shut} theme={theme}>{piece}</WorkSteps>
          : <React.Fragment key={key}>{piece}</React.Fragment>
      })}
      {created.length ? <FileCards ids={created} workspaceId={workspaceId} hold={hold} theme={theme} dark={dark} /> : null}
      {saves ? <SavedCards data={saves} theme={theme} dark={dark} /> : null}
      {working ? (
        <LiveStatus
          avatar={<AgentAvatar agent={writer} dark={dark} foreground={theme.foreground} size={30} working reducedMotion={reducedMotion} />}
          label={liveLabel(segments)}
          theme={theme}
          expanded={workOpen}
          onToggle={steps && foldWork ? () => setWorkOpen(!workOpen) : undefined}
        />
      ) : null}
      {projection.approval ? (
        <ApprovalCard
          key={projection.approval.token}
          requests={projection.approval.requests}
          canRespond={!readOnly && userId === projection.approval.userId}
          onDecide={(approved) => actions.approval(projection.approval!, approved)}
          theme={theme}
          dark={dark}
        />
      ) : null}
      {projection.question && !readOnly ? (
        <AgentQuestion
          key={projection.question.token}
          request={projection.question}
          userId={userId}
          theme={theme}
          onAnswer={actions.answer}
        />
      ) : null}
      {message.status === 'error' ? (
        <T accessibilityRole="alert" style={{ color: theme.muted, fontSize: 14, paddingLeft: 15, paddingVertical: 4 }}>
          {agent.name} could not finish this reply.
        </T>
      ) : null}
    </View>
  )
})

/** What was in the box when Send was held. */
type WaitingDraft = { text: string; files: Attachment[]; reply: ReplyTarget | null; agents: MentionableAgent[] }

const STARTERS = ['What can you do for me?', 'Help me plan my week', 'Look something up for me'] as const

export function AgentThreadView({
  agent,
  messages: savedMessages,
  theme,
  dark,
  userId,
  actions,
  onSend,
  onStop,
  canSend = true,
  error,
  reducedMotion,
  paging = NO_TRANSCRIPT_PAGING,
  pageActions = NO_PAGE_ACTIONS,
  target,
  foldWork = true,
  colleagues,
  mentionable = [],
  people,
  currentPrincipalId,
  notice,
  room,
  attachments,
  dictation,
  draftRef,
  lines = NO_LINES,
  earlier,
  place,
  footer,
  queueScope,
}: {
  /** Names the thread, so messages waiting for the reply are still there after leaving it. */
  queueScope?: string
  foldWork?: boolean
  /** Lines for where the thread's place changed, by the message they come before. The one under `end` follows the last. */
  lines?: ReadonlyMap<string, string>
  /** What was said before the thread came here, above its first message. */
  earlier?: React.ReactNode
  /** Where the agent works, above the message box. */
  place?: (busy: boolean) => React.ReactNode
  /** Stands in for the message box when nothing can be sent here. */
  footer?: React.ReactNode
  room?: ThreadRoom
  attachments?: Attachments
  dictation?: Dictation
  /** Lets speech add to what is typed. */
  draftRef?: React.RefObject<((text: string) => void) | null>
  /** People by principal id, so in a shared thread someone else's message shows who wrote it. */
  people?: ReadonlyMap<string, { name: string; photoUrl?: string }>
  /** The signed-in member's principal: their messages are the right-hand bubbles. */
  currentPrincipalId?: string
  /** A quiet line above the composer, such as how to join a shared thread you are reading. */
  notice?: string
  /** Agents by principal id, so a reply from an agent brought into the thread shows who wrote it. */
  colleagues?: ReadonlyMap<string, AgentIdentity>
  /** Agents the composer can @mention into this thread. */
  mentionable?: readonly MentionableAgent[]
  agent: AgentIdentity
  messages: RoomMessageRecord[]
  theme: Theme
  dark: boolean
  userId: string
  actions: AgentActions
  onSend: (message: OutgoingMessage, nonce: string, mentioned: readonly MentionableAgent[]) => Promise<unknown>
  onStop: (id: string) => Promise<unknown>
  canSend?: boolean
  error?: string
  reducedMotion?: boolean
  paging?: TranscriptPaging
  pageActions?: React.ComponentProps<typeof TranscriptList>['actions']
  target?: TranscriptTarget | null
}) {
  const headerHeight = useHeaderHeight()
  const bubble = agentBubbleColors(agent, dark)
  const [draft, setDraft] = useState('')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const lock = useRef(false)
  // Agents the person picked from the @ list: only these are added or addressed, never a guess from the text.
  const picked = useRef<MentionableAgent[]>([])
  const nonce = useRef<string | null>(null)
  /** Goes up with each message sent from here, which takes the reader to the newest messages. */
  const [sentCount, setSentCount] = useState(0)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const inputRef = useRef<TextInput | null>(null)
  /** Messages on their way, shown at once. Each goes when the saved one arrives. */
  const [sendingNow, setSendingNow] = useState<RoomMessageRecord[]>([])
  const messages = useMemo(() => withLocalMessages(savedMessages, sendingNow), [savedMessages, sendingNow])
  const savedNonces = useRef(new Set<string | undefined>())
  useEffect(() => { savedNonces.current = new Set(savedMessages.map((message) => message.clientNonce)) }, [savedMessages])
  useEffect(() => {
    if (!sendingNow.length) return
    const arrived = new Set(savedMessages.map((message) => message.clientNonce))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- A saved message replaces its local copy.
    if (sendingNow.some((message) => arrived.has(message.clientNonce))) setSendingNow((items) => items.filter((message) => !arrived.has(message.clientNonce)))
  }, [savedMessages, sendingNow])
  useEffect(() => {
    if (!draftRef) return
    draftRef.current = (text) => {
      nonce.current = null
      setDraft((current) => current.trim() ? `${current.trimEnd()} ${text}` : text)
      setTimeout(() => inputRef.current?.focus(), 60)
    }
    return () => { draftRef.current = null }
  }, [draftRef])
  /** From sending until the reply starts, the agent already shows as thinking. */
  const [awaiting, setAwaiting] = useState<string | null>(null)
  useEffect(() => {
    if (!awaiting) return
    const timer = setTimeout(() => setAwaiting(null), REPLY_GRACE_MS)
    return () => clearTimeout(timer)
  }, [awaiting])
  const lastMessage = messages.findLast((message) => !message.deletedAt)
  const awaitingKey = awaiting && lastMessage?.clientNonce === awaiting ? awaiting : null
  const liveIds = useMemo(
    () => new Set(messages.filter((message) => message.status === 'generating').map(messageKey)),
    [messages],
  )
  const { background: bubbleColor, text: bubbleText } = bubble
  // Where a new stretch of the conversation starts, and how close each message sits to the one before. As one string,
  // so a reply being written does not draw every row again.
  const layoutKey = JSON.stringify(messages.map((message, index) => {
    const previous = messages.slice(0, index).findLast((item) => !item.deletedAt)
    return [
      message.id,
      startsNewStretch(previous?.createdAt, message.createdAt) ? message.createdAt : 0,
      previous && previous.authorKind === message.authorKind && previous.authorPrincipalId === message.authorPrincipalId ? 1 : 0,
    ]
  }))
  const layout = useMemo(() => new Map((JSON.parse(layoutKey) as [string, number, number][])
    .map(([id, stretch, together]) => [id, { stretch, together: Boolean(together) }])), [layoutKey])
  const openReply = useCallback((message: RoomMessageRecord) => {
    setReply({
      turnId: message.turnId ?? message.id,
      snippet: messageText(message).replace(/\s+/g, ' ').slice(0, 140) || 'Photo',
      author: message.authorKind === 'human'
        ? (message.authorPrincipalId === currentPrincipalId ? 'yourself' : people?.get(message.authorPrincipalId ?? '')?.name)
        : (colleagues?.get(message.authorPrincipalId ?? '') ?? agent).name,
    })
    setTimeout(() => inputRef.current?.focus(), 320)
  }, [agent, colleagues, currentPrincipalId, people])
  const endId = lines.has(END_LINE) ? lastMessage?.id : undefined
  const roomNow = useRef(room)
  useEffect(() => { roomNow.current = room }, [room])
  const hasRoom = Boolean(room)
  const holdFor = useMemo(() => hasRoom ? (message: RoomMessageRecord): Hold => ({
    groups: () => roomNow.current ? messageActions(message, roomNow.current, canSend ? openReply : undefined) : [],
    onReact: (emoji) => roomNow.current?.onReact(message.id, emoji),
  }) : undefined, [canSend, hasRoom, openReply])
  // Deleted messages keep an empty row, so a page of them still has a place.
  const renderRow = useCallback((message: RoomMessageRecord) => {
    if (message.deletedAt) return null
    // In a shared thread, someone else's message sits on the left under their name.
    const other = message.authorKind === 'human' && currentPrincipalId && message.authorPrincipalId
      && message.authorPrincipalId !== currentPrincipalId && !message.delivery
      ? people?.get(message.authorPrincipalId) ?? { name: 'Someone' }
      : null
    const place = layout.get(message.id)
    const before = lines.get(message.id)
    const after = message.id === endId ? lines.get(END_LINE) : undefined
    return (
      <View style={{ paddingTop: place?.stretch ? 0 : place?.together && !before ? 4 : 14 }}>
        {before ? <SystemLine text={before} theme={theme} /> : null}
        {place?.stretch ? <TimeLine label={chatTimeLabel(place.stretch)} theme={theme} /> : null}
        {message.authorKind === 'system' ? (
          <SystemLine text={message.content} theme={theme} />
        ) : (
          <MessageRow at={message.createdAt} sent={Boolean(message.delivery)} onReply={room && canSend && !message.delivery && message.status !== 'generating' ? () => openReply(message) : undefined}>
            {message.replySnippet ? (
              <ReplyQuote text={message.replySnippet} mine={message.authorKind === 'human' && !other} theme={theme}
                onPress={room && message.replyToTurnId ? () => room.onShowTurn(message.replyToTurnId!) : undefined} />
            ) : null}
            {message.authorKind === 'human' ? (
              <>
                {other && !place?.together ? <AuthorName name={other.name} theme={theme} /> : null}
                <UserMessageBody
                  message={message}
                  mine={!other}
                  workspaceId={room?.workspaceId ?? null}
                  background={other ? theme.surfaceSubtle as string : bubbleColor}
                  color={other ? theme.foreground as string : bubbleText}
                  hold={message.delivery ? undefined : holdFor?.(message)}
                  theme={theme}
                  dark={dark}
                />
                <Delivery state={message.delivery} dark={dark} theme={theme} />
              </>
            ) : (
              <AgentReply
                readOnly={!canSend}
                message={message}
                agent={agent}
                author={message.authorPrincipalId ? colleagues?.get(message.authorPrincipalId) : undefined}
                theme={theme}
                dark={dark}
                userId={userId}
                actions={actions}
                reducedMotion={reducedMotion}
                foldWork={foldWork}
                workspaceId={room?.workspaceId ?? null}
                holdFor={holdFor}
              />
            )}
            {room?.proposals.get(message.id) ? <ThreadProposals items={room.proposals.get(message.id)!} /> : null}
            <ReactionRow reactions={room?.reactions[message.id] ?? []} mine={message.authorKind === 'human' && !other} theme={theme}
              onToggle={(emoji) => room?.onReact(message.id, emoji)} />
            <ReplyCount count={room?.replyCounts.get(message.id) ?? 0} mine={message.authorKind === 'human' && !other} dark={dark}
              onPress={() => room?.onThread(message.id)} />
            {awaitingKey && messageKey(message) === awaitingKey ? (
              <View style={{ paddingTop: 10 }}>
                <LiveStatus
                  avatar={<AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={30} working reducedMotion={reducedMotion} />}
                  label="Thinking"
                  theme={theme}
                />
              </View>
            ) : null}
          </MessageRow>
        )}
        {after ? <SystemLine text={after} theme={theme} /> : null}
      </View>
    )
  }, [actions, agent, awaitingKey, bubbleColor, bubbleText, canSend, colleagues, currentPrincipalId, dark, endId, foldWork, holdFor, layout, lines, openReply, people, reducedMotion, room, theme, userId])
  const generating = messages.findLast(
    (message) => message.status === 'generating',
  )
  const mentionQuery = mentionable.length ? trailingMention(draft) : null
  /** Shows the message at once, sends it, and takes it back if it could not go. */
  async function deliver(message: OutgoingMessage, id: string, agents: readonly MentionableAgent[]) {
    const local: RoomMessageRecord = {
      id: `${LOCAL_MESSAGE_ID}${id}`,
      turnId: id,
      clientNonce: id,
      authorKind: 'human',
      authorPrincipalId: currentPrincipalId,
      content: message.content,
      parts: message.parts as RoomMessageRecord['parts'],
      createdAt: Math.max(Date.now(), (messages.at(-1)?.createdAt ?? 0) + 1),
      delivery: 'sending',
      replyToTurnId: message.replyToTurnId,
      replySnippet: message.replySnippet,
      attachedFileIds: message.includedItems?.map((item) => item.id),
    }
    setSendingNow((items) => [...items.filter((item) => item.clientNonce !== id), local])
    setSentCount((count) => count + 1)
    setAwaiting(id)
    try {
      await onSend(message, id, agents)
      setSendingNow((items) => items.map((item) => item.clientNonce === id ? { ...item, delivery: undefined } : item))
    } catch (reason) {
      // It is in the thread, so it was sent: only the answer about it was lost.
      if (savedNonces.current.has(id)) return
      setSendingNow((items) => items.filter((item) => item.clientNonce !== id))
      setAwaiting(null)
      throw reason
    }
  }
  /** Sends now. While a reply runs this steers: the reply stops first, then the message goes and a new reply starts. */
  async function send() {
    const files: Attachment[] = attachments?.items ?? []
    const message = outgoingMessage(draft, files, reply)
    if ((!message.content && !message.parts?.length) || lock.current || !canSend) return
    lock.current = true
    setFailure('')
    nonce.current ??= `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`
    // Clear the field right away; everything comes back if sending fails.
    const text = draft
    const answering = reply
    setDraft('')
    setReply(null)
    attachments?.setItems([])
    try {
      // The stop lands before the send, so it can never stop the reply this message starts.
      if (generating) await onStop(generating.id).catch(() => undefined)
      await deliver(message, nonce.current, mentionedAgents(text, picked.current))
      picked.current = []
      nonce.current = null
    } catch (reason) {
      setDraft((current) => current || text)
      setReply((current) => current ?? answering)
      attachments?.setItems((current) => current.length ? current : files)
      setFailure(
        errorText(reason, 'Your message could not be sent. Try again.'),
      )
    } finally {
      lock.current = false
    }
  }
  function queue() {
    const files = attachments?.items ?? []
    const message = outgoingMessage(draft, files, reply)
    if (!message.content && !message.parts?.length) return
    waiting.add(draft.trim() || (files.length > 1 ? `${files.length} files` : 'Photo'), { text: draft, files, reply, agents: mentionedAgents(draft, picked.current) })
    picked.current = []
    nonce.current = null
    setDraft('')
    setReply(null)
    attachments?.setItems([])
  }
  const waiting = useMessageQueue<WaitingDraft>({
    scope: queueScope ?? null,
    saved: Boolean(queueScope),
    running: Boolean(generating),
    ready: canSend,
    send: async (held) => {
      setBusy(true)
      setFailure('')
      try {
        await deliver(outgoingMessage(held.text, held.files, held.reply), `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`, held.agents)
        return true
      } catch (reason) {
        setFailure(errorText(reason, 'Your message could not be sent. Try again.'))
        return false
      } finally {
        setBusy(false)
      }
    },
    stop: async () => { if (generating) await onStop(generating.id) },
  })
  /** Back into the box to change it. */
  function editWaiting(id: string) {
    if (draft.trim() || attachments?.items.length) {
      Alert.alert('Finish this message first', 'Send or clear what is in the box, then edit the waiting one.')
      return
    }
    const held = waiting.take(id)
    if (!held) return
    const { text, files, reply: answering, agents } = held.message
    setDraft(text)
    setReply(answering)
    attachments?.setItems(files)
    picked.current = agents
    nonce.current = null
    setTimeout(() => inputRef.current?.focus(), 60)
  }
  const writing = useMemo(() => canSend ? {
    text: draft,
    write: (text: string) => {
      setDraft(text)
      nonce.current = null
    },
  } : null, [canSend, draft])
  async function stop() {
    if (!generating || lock.current) return
    lock.current = true
    setStopping(true)
    waiting.pause()
    setFailure('')
    try {
      await onStop(generating.id)
    } catch (reason) {
      setFailure(
        errorText(reason, 'The reply could not be stopped. Try again.'),
      )
    } finally {
      lock.current = false
      setStopping(false)
    }
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={headerHeight}
    >
      <WritingContext value={writing}>
      <ConversationGestures>
      <TranscriptList
        rows={messages}
        keyOf={messageKey}
        renderRow={renderRow}
        paging={paging}
        actions={pageActions}
        theme={theme}
        followKey={sentCount}
        target={target}
        header={paging.hasOlder ? undefined : earlier}
        keepMounted={liveIds}
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 10 }}
        keyboardShouldPersistTaps="handled"
        // A thread that carries on from somewhere already has a start: its earlier part, just above where you type.
        empty={earlier ? undefined : (
          <View style={{ flex: 1, justifyContent: 'space-between', paddingTop: 60, paddingBottom: 6 }}>
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingBottom: 30 }}>
              <AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={96} working reducedMotion={reducedMotion} />
              <T style={{ marginTop: 8, color: theme.foreground, fontSize: 24, lineHeight: 30, fontFamily: 'GeistSemibold', letterSpacing: -0.5 }}>
                {agent.name}
              </T>
              <T style={{ color: theme.muted, fontSize: 16, lineHeight: 23, textAlign: 'center', maxWidth: 270 }}>
                {agentRoleLine(agent) ?? 'Ask for help the way you’d text a friend.'}
              </T>
            </View>
            {canSend ? (
              <Starters texts={STARTERS} theme={theme} onPick={(text) => { setDraft(text); setTimeout(() => inputRef.current?.focus(), 60) }} />
            ) : null}
          </View>
        )}
      />
      </ConversationGestures>
      </WritingContext>
      {notice && !(error || failure) ? (
        <T style={{ paddingHorizontal: 20, paddingVertical: 8, color: theme.muted, fontSize: 13, textAlign: 'center' }}>
          {notice}
        </T>
      ) : null}
      {error || failure ? (
        <T
          accessibilityRole="alert"
          style={{
            paddingHorizontal: 20,
            paddingVertical: 8,
            color: theme.foreground,
          }}
        >
          {failure || error}
        </T>
      ) : null}
      {canSend ? <WaitingMessages queue={waiting} onEdit={editWaiting} /> : null}
      {canSend && mentionQuery !== null ? (
        <AgentMentionList
          query={mentionQuery}
          candidates={mentionable}
          theme={theme}
          dark={dark}
          onPick={(candidate) => {
            picked.current = [...picked.current.filter((item) => item.principalId !== candidate.principalId), candidate]
            setDraft((current) => insertMention(current, candidate.agent.name))
            nonce.current = null
          }}
        />
      ) : null}
      {canSend ? place?.(Boolean(generating) || busy) : footer}
      {canSend ? (
        <MessageCapsule
          value={draft}
          onChangeText={(text) => {
            setDraft(text)
            nonce.current = null
          }}
          placeholder={`Message ${agent.name}`}
          onSend={() => void send()}
          onStop={() => void stop()}
          onQueue={queue}
          generating={Boolean(generating)}
          sending={busy || stopping}
          attachments={attachments}
          dictation={dictation}
          reply={reply ? { label: reply.author ? `Replying to ${reply.author}` : 'Replying', text: reply.snippet } : null}
          onClearReply={() => setReply(null)}
          inputRef={inputRef}
        />
      ) : null}
    </KeyboardAvoidingView>
  )
}

const NOTHING = async () => undefined
const nothing = () => {}
const NO_ACTIONS: AgentActions = { approval: NOTHING, answer: NOTHING }

/** A new thread while it is being made: the empty thread it is about to be, in the same place, so nothing moves. */
export function FreshAgentThread({ agent, theme, dark }: { agent: AgentIdentity; theme: Theme; dark: boolean }) {
  // Neither is used: they are what draws the + and the microphone.
  const attachments = useAttachments(null)
  const dictation = useDictation({ workspaceId: null, onText: nothing, onPlans: nothing })
  return (
    <View pointerEvents="none" style={{ flex: 1 }}>
      <AgentThreadView attachments={attachments} dictation={dictation} agent={agent} messages={[]} theme={theme} dark={dark} userId="" actions={NO_ACTIONS} onSend={NOTHING} onStop={NOTHING} />
    </View>
  )
}

/** The rows under a held message. */
function messageActions(message: RoomMessageRecord, room: ThreadRoom, onReply?: (message: RoomMessageRecord) => void): MenuGroups {
  const text = messageText(message)
  return [
    [
      ...(onReply ? [{ label: 'Reply', icon: 'arrowshape.turn.up.left', onPress: () => onReply(message) }] : []),
      { label: 'Start a thread', icon: 'bubble.left.and.bubble.right', onPress: () => room.onThread(message.id) },
      ...(text ? [
        { label: 'Copy', icon: 'doc.on.doc', onPress: () => room.onCopy(text) },
        { label: 'Copy link', icon: 'link', onPress: () => room.onCopyLink(message.id) },
        { label: 'Share', icon: 'square.and.arrow.up', onPress: () => room.onShare(text) },
        ...(message.authorKind === 'human' ? [] : [{ label: 'Save as a note', icon: 'note.text.badge.plus', onPress: () => room.onSaveNote(text) }]),
      ] : []),
    ],
    [
      { label: 'Mark as unread', icon: 'envelope.badge', onPress: room.onMarkUnread },
      ...(message.authorKind === 'human' ? [] : [{ label: 'Report', icon: 'flag', onPress: () => room.onReport(message.id) }]),
    ],
  ]
}
