import { NativeSegmented } from '../navigation/NativeSegmented'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { useHeaderHeight } from '@react-navigation/elements'
import * as Clipboard from 'expo-clipboard'
import { Image } from 'expo-image'
import { hapticSelect } from '../../lib/haptics'
import { MessageCapsule } from '../chat/MessageCapsule'
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  View,
} from 'react-native'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MoreHorizontal,
  PanelLeft,
  X,
} from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import type {
  AgentComputer,
  AgentFiles,
  AgentRecord,
} from '../../services/agentThreadService'
import type { RoomMessageRecord } from '../../lib/roomMessages'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { NO_TRANSCRIPT_PAGING, type TranscriptPaging } from '../../lib/transcriptPaging'
import { TranscriptList, type TranscriptTarget } from '../chat/TranscriptList'
import {
  TOOL_UI_DONE_STATES,
  buildAssistantVisualSegments,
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
import { AgentMentionList, insertMention, mentionedAgents, trailingMention, type MentionableAgent } from './AgentMentions'
import { AgentAvatar } from '../shell/AgentAvatar'
import { contrastTextColor, hexToRgb, themeCreatureFills } from '../../lib/agentCreature'
import { Button, IconButton, T } from '../shell/primitives'
import { WorkMarkdown } from '../work/WorkMarkdown'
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

const NO_PAGE_ACTIONS = { loadOlder() {}, loadNewer() {}, showLatest() {}, keepPages() {} }

export function AgentHeader({
  theme,
  dark,
  agent,
  title,
  onDrawer,
  onDetails,
  onOptions,
}: {
  theme: Theme
  dark: boolean
  agent: AgentIdentity
  title: string
  onDrawer: () => void
  onDetails: () => void
  onOptions: () => void
}) {
  return (
    <View
      style={{
        height: 50,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        gap: 3,
        borderBottomWidth: 1,
        borderColor: theme.border,
      }}
    >
      <IconButton
        icon={PanelLeft}
        label="Open navigation"
        theme={theme}
        onPress={onDrawer}
      />
      <T style={{ color: theme.muted, fontSize: 11 }}>Workspace</T>
      <ChevronRight size={11} color={theme.muted} />
      <T style={{ color: theme.muted, fontSize: 11 }}>Agents</T>
      <ChevronRight size={11} color={theme.muted} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${agent.name} details`}
        onPress={onDetails}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
      >
        <AgentAvatar
          agent={agent}
          dark={dark}
          foreground={theme.foreground}
          size={18}
        />
        <T style={{ color: theme.foreground, fontSize: 11 }}>{agent.name}</T>
      </Pressable>
      <ChevronRight size={11} color={theme.muted} />
      <T
        numberOfLines={1}
        style={{ flex: 1, color: theme.muted, fontSize: 11 }}
      >
        {title}
      </T>
      <IconButton
        icon={MoreHorizontal}
        label="Thread options"
        theme={theme}
        onPress={onOptions}
      />
    </View>
  )
}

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
      {open ? (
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
      ) : null}
    </View>
  )
}

/** The settled turn's top row; tapping it shows the work back in place. */
function WorkedForRow({ label, expanded, onToggle, theme }: { label: string; expanded: boolean; onToggle: () => void; theme: Theme }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={label}
      onPress={() => {
        hapticSelect()
        onToggle()
      }}
      hitSlop={4}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, alignSelf: 'flex-start' }}
    >
      <T style={{ fontSize: 14, color: theme.muted }}>{label}</T>
      {expanded ? <ChevronDown size={14} color={theme.mutedLight} /> : <ChevronRight size={14} color={theme.mutedLight} />}
    </Pressable>
  )
}

export function AgentFold({
  title,
  children,
  theme,
}: {
  title: string
  children: React.ReactNode
  theme: Theme
}) {
  const [open, setOpen] = useState(false)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={() => setOpen(!open)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 6,
          alignSelf: 'flex-start',
        }}
      >
        <T style={{ color: theme.muted, fontSize: 14 }}>{title}</T>
        {open ? (
          <ChevronDown size={14} color={theme.muted} />
        ) : (
          <ChevronRight size={14} color={theme.muted} />
        )}
      </Pressable>
      {open ? (
        <View
          style={{
            padding: 12,
            backgroundColor: theme.surfaceSubtle,
            borderRadius: 14,
            borderCurve: 'continuous',
          }}
        >
          {children}
        </View>
      ) : null}
    </View>
  )
}

function AgentDecision({
  theme,
  title,
  children,
  run,
  canRespond,
}: {
  theme: Theme
  title: string
  children?: React.ReactNode
  run: (value: boolean) => Promise<unknown>
  canRespond: boolean
}) {
  const pending = useRef(false)
  const [state, set] = useState<'idle' | 'busy' | 'sent'>('idle')
  const [error, setError] = useState('')
  const submit = async (approved: boolean) => {
    if (pending.current || state === 'sent') return
    pending.current = true
    set('busy')
    setError('')
    try {
      await run(approved)
      set('sent')
    } catch (reason) {
      set('idle')
      setError(
        reason instanceof Error ? reason.message : 'Unable to send decision.',
      )
    } finally {
      pending.current = false
    }
  }
  return (
    <View
      style={{
        padding: 14,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.border,
        gap: 10,
        marginVertical: 10,
        backgroundColor: theme.surfaceSubtle,
      }}
    >
      <T style={{ color: theme.foreground, fontWeight: '600' }}>{title}</T>
      {children}
      {error ? (
        <T accessibilityRole="alert" style={{ color: theme.foreground }}>
          {error}
        </T>
      ) : null}
      {state === 'sent' ? (
        <T style={{ color: theme.muted }}>Decision sent</T>
      ) : !canRespond ? (
        <T style={{ color: theme.muted, fontSize: 12 }}>
          Waiting for the person who started this run.
        </T>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button
            theme={theme}
            secondary
            disabled={state === 'busy'}
            onPress={() => void submit(true)}
          >
            Approve
          </Button>
          <Button
            theme={theme}
            disabled={state === 'busy'}
            onPress={() => void submit(false)}
          >
            Deny
          </Button>
        </View>
      )}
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
const AgentSegment = memo(function AgentSegment({ segment, theme }: { segment: AssistantVisualSegment; theme: Theme }) {
  if (segment.kind === 'text') {
    return segment.block.text ? <WorkMarkdown text={segment.block.text} theme={theme} variant="chat" /> : null
  }
  if (segment.kind === 'question') return <AnsweredQuestions items={segment.block.items} theme={theme} />
  if (segment.kind === 'tools') return <AgentToolGroup items={segment.items} theme={theme} />
  if (segment.kind === 'reasoning') {
    return segment.block.text.trim() ? (
      <AgentFold theme={theme} title="Reasoning">
        <WorkMarkdown text={segment.block.text} theme={theme} />
      </AgentFold>
    ) : null
  }
  return null
})

const AgentReply = memo(function AgentReply({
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
}: {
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
  const segments = useMemo(() => buildAssistantVisualSegments(projection.blocks), [projection.blocks])
  const settled = message.status !== 'generating'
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
  const replyText = projection.blocks
    .filter((block) => block.kind === 'text')
    .map((block) => block.text)
    .join('\n\n')
    .trim()
  const guest = author && author.id !== agent.id ? author : undefined
  const writer = guest ?? agent
  return (
    <View style={{ gap: 4 }}>
      {guest ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 2 }}>
          <AgentAvatar agent={guest} dark={dark} foreground={theme.foreground} size={20} />
          <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontFamily: 'GeistMedium' }}>
            {guest.name}
          </T>
        </View>
      ) : null}
      {collapse && collapse.collapsedIndexes.length ? (
        <WorkedForRow
          theme={theme}
          expanded={workOpen}
          onToggle={() => setWorkOpen(!workOpen)}
          label={workedForLabel(
            message.updatedAt && message.updatedAt > message.createdAt ? message.updatedAt - message.createdAt : null,
            collapse.collapsedToolCallCount,
          )}
        />
      ) : null}
      {segments.map((segment, index) =>
        !workOpen && collapsed.has(index) ? null : (
          <AgentSegment key={`${segment.kind}:${segment.originIndex}`} segment={segment} theme={theme} />
        ),
      )}
      {working ? (
        <View style={{ paddingTop: 6 }}>
          <AgentAvatar
            agent={writer}
            dark={dark}
            foreground={theme.foreground}
            size={24}
            working
            reducedMotion={reducedMotion}
          />
        </View>
      ) : null}
      {message.status !== 'generating' && replyText ? (
        <ReplyActions theme={theme} text={replyText} />
      ) : null}
      {projection.approval ? (
        <AgentDecision
          key={projection.approval.token}
          title="Agent needs your approval"
          theme={theme}
          canRespond={!readOnly && userId === projection.approval.userId}
          run={(approved) => actions.approval(projection.approval!, approved)}
        >
          <AgentFold
            title={projection.approval.requests
              .map((request) => request.toolName)
              .join(', ')}
            theme={theme}
          >
            <T selectable style={{ color: theme.muted, fontSize: 12 }}>
              {JSON.stringify(
                projection.approval.requests.map((request) => ({
                  tool: request.toolName,
                  input: request.input,
                })),
                null,
                2,
              )}
            </T>
          </AgentFold>
        </AgentDecision>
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
        <T accessibilityRole="alert" style={{ color: theme.muted }}>
          The response could not be completed.
        </T>
      ) : null}
    </View>
  )
})

/** Copy / share under a settled reply. */
function ReplyActions({ theme, text }: { theme: Theme; text: string }) {
  const [copied, setCopied] = useState(false)
  const button = (symbol: string, label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
      })}
    >
      <Image source={`sf:${symbol}`} style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.muted as string} />
    </Pressable>
  )
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: -7 }}>
      {button(copied ? 'checkmark' : 'square.on.square', copied ? 'Copied' : 'Copy reply', () => {
        void Clipboard.setStringAsync(text)
        hapticSelect()
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      })}
      {button('square.and.arrow.up', 'Share reply', () => void Share.share({ message: text }))}
    </View>
  )
}

/**
 * Your messages to an agent wear its body color, so each conversation reads as
 * that agent's. The default Overlay agent is monochrome and keeps the neutral
 * bubble; text picks dark or light from the fill.
 */
function agentBubbleColors(
  agent: { isDefault?: boolean; avatarColor?: string },
  dark: boolean,
  theme: Theme,
): { background: string; text: string } {
  // Unparseable (non-hex) colors keep the neutral bubble rather than guess contrast.
  if (agent.isDefault || !agent.avatarColor || !hexToRgb(agent.avatarColor)) {
    return { background: theme.surfaceSubtle as string, text: theme.foreground as string }
  }
  const fills = themeCreatureFills(agent.avatarColor)
  const background = dark ? fills.dark : fills.light
  return { background, text: contrastTextColor(background) }
}

export function AgentThreadView({
  agent,
  messages,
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
}: {
  foldWork?: boolean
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
  onSend: (text: string, nonce: string, mentioned: readonly MentionableAgent[]) => Promise<unknown>
  onStop: (id: string) => Promise<unknown>
  canSend?: boolean
  error?: string
  reducedMotion?: boolean
  paging?: TranscriptPaging
  pageActions?: React.ComponentProps<typeof TranscriptList>['actions']
  target?: TranscriptTarget | null
}) {
  const headerHeight = useHeaderHeight()
  const bubble = agentBubbleColors(agent, dark, theme)
  const [draft, setDraft] = useState('')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  /** Messages held (long press on send) until the running reply finishes, oldest first. */
  const [queued, setQueued] = useState<Array<{ text: string; agents: MentionableAgent[] }>>([])
  const lock = useRef(false)
  // Agents the person picked from the @ list: only these are added or addressed, never a guess from the text.
  const picked = useRef<MentionableAgent[]>([])
  const nonce = useRef<string | null>(null)
  /** Goes up with each message sent from here, which takes the reader to the newest messages. */
  const [sentCount, setSentCount] = useState(0)
  const liveIds = useMemo(
    () => new Set(messages.filter((message) => message.status === 'generating').map((message) => message.id)),
    [messages],
  )
  const { background: bubbleColor, text: bubbleText } = bubble
  // Deleted messages keep an empty row, so a page of them still has a place.
  const renderRow = useCallback((message: RoomMessageRecord) => {
    if (message.deletedAt) return null
    // In a shared thread, someone else's message sits on the left under their name.
    const other = message.authorKind === 'human' && currentPrincipalId && message.authorPrincipalId
      && message.authorPrincipalId !== currentPrincipalId && !message.delivery
      ? people?.get(message.authorPrincipalId) ?? { name: 'Someone' }
      : null
    return (
      <View style={{ paddingBottom: 26 }}>
        {other ? (
          <View style={{ alignSelf: 'flex-start', maxWidth: '82%', gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <MemberAvatar name={other.name} photoUrl={other.photoUrl} size={18} />
              <T style={{ color: theme.muted, fontSize: 13, fontFamily: 'GeistMedium' }}>{other.name}</T>
            </View>
            <View
              style={{
                paddingHorizontal: 16,
                paddingVertical: 10,
                backgroundColor: theme.surfaceSubtle,
                borderRadius: 22,
                borderCurve: 'continuous',
              }}
            >
              <T selectable style={{ color: theme.foreground, fontSize: 16, lineHeight: 22 }}>
                {message.content}
              </T>
            </View>
          </View>
        ) : message.authorKind === 'human' ? (
          <View
            style={{
              alignSelf: 'flex-end',
              maxWidth: '82%',
              paddingHorizontal: 16,
              paddingVertical: 10,
              backgroundColor: bubbleColor,
              borderRadius: 22,
              borderCurve: 'continuous',
            }}
          >
            <T selectable style={{ color: bubbleText, fontSize: 16, lineHeight: 22 }}>
              {message.content}
            </T>
          </View>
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
          />
        )}
      </View>
    )
  }, [actions, agent, bubbleColor, bubbleText, canSend, colleagues, currentPrincipalId, dark, foldWork, people, reducedMotion, theme, userId])
  const generating = messages.findLast(
    (message) => message.status === 'generating',
  )
  const mentionQuery = mentionable.length ? trailingMention(draft) : null
  /** Sends now. While a reply runs this steers: the reply stops first, then the message goes and a new reply starts. */
  async function send() {
    if (!draft.trim() || lock.current || !canSend) return
    lock.current = true
    setBusy(true)
    setFailure('')
    nonce.current ??= `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`
    // Clear the field right away; the text comes back if sending fails.
    const text = draft
    setDraft('')
    setSentCount((count) => count + 1)
    try {
      // The stop lands before the send, so it can never stop the reply this message starts.
      if (generating) await onStop(generating.id).catch(() => undefined)
      await onSend(text, nonce.current, mentionedAgents(text, picked.current))
      picked.current = []
      nonce.current = null
    } catch (reason) {
      setDraft((current) => current || text)
      setFailure(
        reason instanceof Error ? reason.message : 'Could not send message.',
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function queue() {
    const text = draft.trim()
    if (!text) return
    setQueued((items) => [...items, { text: draft, agents: mentionedAgents(draft, picked.current) }])
    picked.current = []
    nonce.current = null
    setDraft('')
  }
  // A held message goes once the reply settles, one per reply: after each one, the next waits for its reply to start.
  const [recheck, setRecheck] = useState(0)
  const startGrace = useRef(0)
  useEffect(() => {
    if (generating) startGrace.current = 0
    if (generating || queued.length === 0 || lock.current || !canSend) return
    const wait = startGrace.current - Date.now()
    if (wait > 0) {
      const timer = setTimeout(() => setRecheck((value) => value + 1), wait)
      return () => clearTimeout(timer)
    }
    const [next, ...rest] = queued
    lock.current = true
    setQueued(rest)
    setBusy(true)
    setSentCount((count) => count + 1)
    void onSend(next.text, `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`, next.agents)
      .catch((reason: unknown) => {
        setQueued((items) => [next, ...items])
        setFailure(reason instanceof Error ? reason.message : 'Could not send message.')
      })
      .finally(() => {
        startGrace.current = Date.now() + 3_000
        lock.current = false
        setBusy(false)
      })
  }, [canSend, generating, onSend, queued, recheck])
  async function stop() {
    if (!generating || lock.current) return
    lock.current = true
    setStopping(true)
    setFailure('')
    try {
      await onStop(generating.id)
    } catch (reason) {
      setFailure(
        reason instanceof Error ? reason.message : 'Unable to stop response.',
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
      <TranscriptList
        rows={messages}
        renderRow={renderRow}
        paging={paging}
        actions={pageActions}
        theme={theme}
        followKey={sentCount}
        target={target}
        keepMounted={liveIds}
        contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 16 }}
        keyboardShouldPersistTaps="handled"
        empty={
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingVertical: 40 }}>
            <AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={96} working reducedMotion={reducedMotion} />
            <T style={{ color: theme.foreground, fontSize: 22, fontFamily: 'GeistMedium', letterSpacing: -0.4 }}>
              {agent.name}
            </T>
            <T style={{ color: theme.muted, fontSize: 15, textAlign: 'center' }}>
              Hand me a task to get started.
            </T>
          </View>
        }
      />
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
      {queued.length > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 6 }}>
          <T numberOfLines={1} style={{ flex: 1, color: theme.muted, fontSize: 13 }}>
            {queued.length === 1 ? `Sends after the reply: ${queued[0].text.trim()}` : `${queued.length} messages send after the reply`}
          </T>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel waiting messages" hitSlop={8}
            onPress={() => setQueued([])}>
            <X size={16} color={theme.muted as string} />
          </Pressable>
        </View>
      ) : null}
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
        />
      ) : null}
    </KeyboardAvoidingView>
  )
}

export function AgentDetailsView({
  agent,
  computer,
  computerError,
  files,
  onFile,
  theme,
  dark,
  onWeb,
  onEdit,
  onClose,
}: {
  agent: AgentRecord
  computer: AgentComputer | null | undefined
  computerError?: boolean
  files?: AgentFiles
  onFile?: (file: NonNullable<AgentFiles>[number]) => void
  theme: Theme
  dark: boolean
  onWeb: () => void
  onEdit: () => void
  onClose: () => void
}) {
  const [tab, setTab] = useState('Details')
  const { chatModels } = useAppSession()
  return (
    <View
      style={{
        backgroundColor: theme.surface,
        borderTopLeftRadius: 18,
        borderTopRightRadius: 18,
        padding: 20,
        paddingBottom: 34,
        minHeight: 430,
      }}
    >
      <View
        style={{
          alignSelf: 'center',
          width: 32,
          height: 4,
          borderRadius: 3,
          backgroundColor: theme.border,
          marginBottom: 14,
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          gap: 14,
          alignItems: 'center',
          marginBottom: 20,
        }}
      >
        <AgentAvatar
          agent={agent}
          dark={dark}
          foreground={theme.foreground}
          size={52}
        />
        <View style={{ flex: 1, gap: 5 }}>
          <T
            style={{ color: theme.foreground, fontSize: 23, fontWeight: '600' }}
          >
            {agent.name}
          </T>
          <T style={{ color: theme.muted, fontSize: 12 }}>
            {agentRoleLine(agent)}
          </T>
        </View>
        <IconButton
          icon={X}
          label="Close agent details"
          theme={theme}
          onPress={onClose}
        />
      </View>
      <NativeSegmented
        value={tab}
        onChange={setTab}
        options={['Details', 'Library', 'Computer'].map((value) => ({ label: value, value }))}
      />
      {tab === 'Details' ? (
        <>
          <T style={{ color: theme.muted, lineHeight: 22, marginVertical: 20 }}>
            {agent.description ||
              'Keeps work moving, connects the dots, and brings you in when it matters.'}
          </T>
          {[
            ['Model', agentModelName(agent.modelId, chatModels)],
            [
              'Access',
              agent.visibility === 'creator' ? 'Only me' : 'Workspace',
            ],
            ['Tools', `${agent.allowedToolIds.length} enabled`],
          ].map(([label, value]) => (
            <View
              key={label}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                paddingVertical: 12,
                borderBottomWidth: 1,
                borderColor: theme.border,
              }}
            >
              <T style={{ color: theme.muted, fontSize: 13 }}>{label}</T>
              <T style={{ color: theme.foreground, fontSize: 13 }}>{value}</T>
            </View>
          ))}
          {agent.canEdit ? (
            <Button theme={theme} onPress={onEdit}>
              Edit agent
            </Button>
          ) : null}
        </>
      ) : tab === 'Library' ? (
        <ScrollView
          style={{ maxHeight: 300 }}
          contentContainerStyle={{ paddingVertical: 20, gap: 12 }}
        >
          {files?.length ? (
            files.map((file) => (
              <Button
                key={file._id}
                secondary
                theme={theme}
                onPress={() => onFile?.(file)}
              >
                {file.name}
              </Button>
            ))
          ) : (
            <T style={{ color: theme.muted }}>
              {files === undefined
                ? 'Loading files…'
                : files === null
                  ? 'Could not load files.'
                  : 'No files yet'}
            </T>
          )}
        </ScrollView>
      ) : (
        <View
          style={{
            padding: 18,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 10,
            marginTop: 20,
            gap: 12,
          }}
        >
          <T style={{ color: theme.foreground, fontWeight: '600' }}>
            {computerError
              ? 'Computer status unavailable'
              : computer === undefined
                ? 'Loading computer status…'
                : computer
                  ? `Computer ${computer.status}`
                  : 'No computer connected'}
          </T>
          <T style={{ color: theme.muted, fontSize: 12 }}>
            Open on web to view the desktop.
          </T>
          <Button theme={theme} secondary icon={ExternalLink} onPress={onWeb}>
            Open on web
          </Button>
        </View>
      )}
    </View>
  )
}

