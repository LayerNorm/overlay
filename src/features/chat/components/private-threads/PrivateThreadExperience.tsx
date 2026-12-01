'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useChat } from '@ai-sdk/react'
import { lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from 'ai'
import { CloudOff, Folder, KeyRound, Laptop, MoreHorizontal, Search, Trash2 } from 'lucide-react'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { AppScreenBody, AppScreenHeader, AppScreenShell, type AppScreenShellProps } from '@overlay/modules-react/shell'
import { MarkdownMessage, ToolApproval, UserMessageBubble } from '@overlay/chat-react'
import { AssistantVisualBlocks, ExchangeLoadingState, responseLoadingPresentation } from '@overlay/chat-react/transcript'
import { buildAssistantVisualSequence } from '@overlay/chat-core'
import type { LocalThread, WorkspaceAgentLike } from './private-thread-types'
import { AgentCreature } from '@/components/orb/Creature'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages, useLocalThreadsBridge, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { STREAM_RENDER_THROTTLE_MS } from '@/shared/chat/transcript-limits'
import { agentToolCapabilities } from '@/shared/agents/tool-groups'
import { formatBytes } from '@/shared/storage/storage-limits'
import { folderName } from '@/components/desktop/this-computer'
import { ChatComposer } from '../ChatComposer'
import { NearbyRow, NearbyRows, ROW_LABEL_CHARS } from '../timeline/NearbyRow'
import { ThreadSearchDialog } from '../timeline/ThreadSearchDialog'
import { roomMessageDomId } from '../collaboration/room-message-view'
import { ConversationEmptyHero } from '../ConversationEmptyHero'
import type { MentionInputHandle } from '../chat-interface/MentionInput'
import { FolderMenu, folderPlace } from '../ComposerMenus'
import { CloudSyncChoice, NotSyncedLabel } from './CloudSyncChoice'
import { DesktopChatTransport, TurnNotSentError, type PrivateTurnSettings } from './desktop-chat-transport'
import { pendingPrivateApprovals, privateApprovalMode, privateThreadWindowRows, privateTranscript, withUnsavedAsk } from './private-thread-view'
import { privateThreadSearch } from './search-private-thread'
import { usePrivateThreadScroll } from './usePrivateThreadScroll'
import { useShortenedMessages } from './useShortenedMessages'
import { readPrivateThread, usePrivateThreadWindow, type LoadedThread } from './usePrivateThreadWindow'
import { usePrivateModel } from './usePrivateModel'
import { usePrivateThreadSwitch } from './usePrivateThreadSwitch'
import type { DesktopBridge } from '@overlay/desktop-bridge'

const NOOP = () => {}

/** The agent's panel beside the thread, the same one synced agent threads have. */
export type PrivateThreadPanel = Pick<AppScreenShellProps, 'rightPanel' | 'rightPanelWidth' | 'onRightPanelClose' | 'onRightPanelResize'>

/**
 * A thread that runs and is stored only on this computer (internal/develop/private-threads.md). It uses the same
 * header, transcript blocks and composer as a synced agent thread; the agent loop runs in the desktop app.
 */
export function PrivateThreadExperience({ threadId, workspaceId, agent: savedAgent, permissionDraft, headerActions, panel }: {
  threadId: string
  workspaceId: string
  agent: WorkspaceAgentLike
  /** The panel's Permissions, which may not be saved yet. */
  permissionDraft: { dirty: boolean; permissionMode: 'ask' | 'auto' }
  headerActions?: ReactNode
  panel?: PrivateThreadPanel
}) {
  const agent = withUnsavedAsk(savedAgent, permissionDraft)
  const bridge = useLocalThreadsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const paged = useLocalThreadPages() !== null
  const [loaded, setLoaded] = useState<LoadedThread | 'missing' | null>(null)

  useEffect(() => {
    if (!bridge || !owner) return
    let live = true
    readPrivateThread(bridge, { owner, threadId }, paged)
      .then((result) => { if (live) setLoaded(result) })
      .catch(() => { if (live) setLoaded('missing') })
    return () => { live = false }
  }, [bridge, owner, paged, threadId])

  if (!bridge || !owner) {
    return <PrivateNotice title="This thread is private" body="It runs and is stored only on the computer it was started on. Open Overlay on that computer to read it." />
  }
  if (loaded === 'missing') {
    return <PrivateNotice title="This thread isn’t on this computer" body="Private threads stay on the computer they were started on, for the account that started them." />
  }
  if (!loaded) return null
  return <PrivateThreadView key={threadId} bridge={bridge} owner={owner} paged={paged} agent={agent} initial={loaded} headerActions={headerActions} panel={panel} />
}

function PrivateNotice({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex h-full min-h-0 flex-1 items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <CloudOff size={20} strokeWidth={1.75} className="mx-auto mb-3 text-(--muted)" />
        <p className="text-sm text-(--foreground)">{title}</p>
        <p className="mt-1 text-xs leading-relaxed text-(--muted-light)">{body}</p>
      </div>
    </div>
  )
}

function PrivateThreadView({ bridge, owner, paged, agent, initial, headerActions, panel }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  /** The desktop app reads threads in pages. */
  paged: boolean
  agent: WorkspaceAgentLike
  initial: LoadedThread
  headerActions?: ReactNode
  panel?: PrivateThreadPanel
}) {
  const router = useRouter()
  const { capabilities } = useOverlayCapabilities()
  const [thread, setThread] = useState(initial.thread)
  const threadId = thread.id
  const { keys } = useLocalModelKeys()
  const localMcp = useDesktopBridge()?.info.capabilities.includes('localMcp') ?? false
  const model = usePrivateModel(bridge, keys, agent.modelId, owner.workspaceId)
  const resolvedModel = model.resolved
  const approvalMode = privateApprovalMode(agent)
  const turnSettings = useMemo<PrivateTurnSettings | null>(() => resolvedModel ? {
    model: resolvedModel,
    agent: {
      name: agent.name,
      ...(agent.instructions ? { instructions: agent.instructions } : {}),
      // Only a desktop app that runs local MCP servers accepts the flag.
      ...(localMcp && agentToolCapabilities(agent.allowedToolIds ?? []).has('mcp') ? { localMcp: true } : {}),
    },
    approvalMode,
  } : null, [agent.allowedToolIds, agent.instructions, agent.name, approvalMode, localMcp, resolvedModel])
  // One transport per thread; it sends with the model chosen at send time.
  const [transport] = useState(() => new DesktopChatTransport({ bridge, owner, threadId, paged }))
  useEffect(() => { transport.applySettings(turnSettings) }, [transport, turnSettings])
  const chat = useChat({
    id: threadId,
    messages: initial.messages,
    transport,
    throttle: STREAM_RENDER_THROTTLE_MS,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onError: (error) => {
      toast.error(error.message || 'The model call failed.')
      if (paged && error instanceof TurnNotSentError) restoreUnsentRef.current(error.unsent)
    },
    onFinish: () => transport.continueReply(() => resumeRef.current()),
  })
  const { messages, status, sendMessage, stop, setMessages, addToolApprovalResponse, resumeStream } = chat
  const resumeRef = useRef(resumeStream)
  const restoreUnsentRef = useRef<(message: UIMessage | undefined) => void>(NOOP)
  // The desktop app says when a turn runs, so this stays true between the messages of a long reply.
  const [hostRunning, setHostRunning] = useState(initial.running)
  const running = status === 'submitted' || status === 'streaming' || hostRunning

  const checkRef = useRef(NOOP)
  const { listRef, spacerRef, hasContentBelow, isFollowing, onScroll, jumpToLatest, startJump, isJumping } = usePrivateThreadScroll({
    threadId, messages, sending: status === 'submitted' && messages.at(-1)?.role === 'user',
    onScrolled: useCallback(() => checkRef.current(), []),
  })
  const rereadRef = useRef<(messageId: string) => Promise<void>>(async () => undefined)
  const shortened = useShortenedMessages({
    bridge, owner, threadId, reread: useCallback((messageId: string) => rereadRef.current(messageId), []),
  }, initial)
  const { note: noteShortened, keep: keepShortened } = shortened
  const threadWindow = usePrivateThreadWindow({
    bridge, owner, threadId, paged, initial, tail: messages, setTail: setMessages, running, listRef, isFollowing,
    startJump, isJumping,
    onRead: useCallback((page: LoadedThread) => noteShortened(page.messages, page.shortened), [noteShortened]),
  })
  const { pages, hasOlder, hasGap, loading, load, check, refresh, reread, openMessage, highlighted, showLatest } = threadWindow
  useEffect(() => {
    const loadedIds = new Set([...pages, ...messages].map((message) => message.id))
    keepShortened((messageId) => loadedIds.has(messageId))
  }, [keepShortened, messages, pages])
  const showEnd = useCallback(() => {
    showLatest()
    jumpToLatest()
  }, [jumpToLatest, showLatest])

  // Title and model changes come from the desktop app. A reply this page isn't reading is read from disk when it ends,
  // and so is one that stopped or failed, which the desktop app may have saved more of and closed.
  useEffect(() => {
    const offThreads = bridge.on('localThreads.threads', (changed) => {
      if (changed.userId !== owner.userId || changed.workspaceId !== owner.workspaceId || changed.deletedThreadId) return
      void readPrivateThread(bridge, { owner, threadId }, paged).then((result) => setThread(result.thread)).catch(NOOP)
    })
    const offTurn = bridge.on('localThreads.turn', (event) => {
      if (event.threadId !== threadId) return
      if (event.state === 'running') {
        setHostRunning(true)
        return
      }
      const upToDate = transport.reads(event.turnId) && (!paged || event.state === 'finished')
      void (upToDate ? Promise.resolve() : refresh().then(NOOP, NOOP)).then(() => setHostRunning(false))
    })
    return () => { offThreads(); offTurn() }
  }, [bridge, owner, paged, refresh, threadId, transport])

  const [input, setInput] = useState('')
  const [inputRevision, setInputRevision] = useState(0)
  const textareaRef = useRef<MentionInputHandle | null>(null)
  const send = useCallback(() => {
    const text = input.trim()
    if (!text || running) return
    if (!turnSettings) return
    setInput('')
    setInputRevision((value) => value + 1)
    showLatest()
    void sendMessage({ text })
  }, [input, running, sendMessage, showLatest, turnSettings])
  // A message the desktop app didn't take isn't in the thread, so it goes back in the box instead of only looking sent.
  const restoreUnsent = useCallback((unsent: UIMessage | undefined) => {
    const putBack = () => {
      const text = unsent?.parts.map((part) => part.type === 'text' ? part.text : '').join('') ?? ''
      if (!text) return
      setInput((current) => current || text)
      setInputRevision((value) => value + 1)
    }
    refresh().then((latest) => {
      if (!latest.messages.some((message) => message.id === unsent?.id)) putBack()
    }, () => {
      if (!unsent) return
      setMessages((current) => current.filter((message) => message.id !== unsent.id))
      putBack()
    })
  }, [refresh, setMessages])
  useEffect(() => {
    resumeRef.current = resumeStream
    restoreUnsentRef.current = restoreUnsent
    checkRef.current = check
    rereadRef.current = reread
  }, [check, reread, restoreUnsent, resumeStream])

  const transcript = useMemo(() => ({
    messages: privateTranscript([...pages, ...messages], running),
    room: null,
    privateThread: { workspaceId: owner.workspaceId, threadId },
  }), [messages, owner.workspaceId, pages, running, threadId])
  const { rows, gapBefore } = privateThreadWindowRows(pages, messages, { running, hasGap })
  const shownRows = rows.map((row) => {
    const rest = shortened.rest(row.message.id)
    return {
      ...row,
      message: shortened.view(row.message),
      rest,
      more: rest ? (
        <ShowMore bytes={rest.bytes} loading={shortened.loading === row.message.id}
          onLoad={() => void shortened.loadMore(row.message.id)} />
      ) : null,
    }
  })
  const started = rows.length > 0
  const footer = (
    <PrivateThreadFooter
      bridge={bridge}
      thread={thread}
      started={started}
      busy={running}
      onFolder={async (folder) => {
        try {
          setThread((await bridge.call('localThreads.update', { owner, threadId, folder })).thread)
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Couldn’t use that folder.')
        }
      }}
    />
  )
  const [deleting, setDeleting] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const canSearch = paged && started
  const search = useMemo(() => privateThreadSearch({ bridge: paged ? bridge : null, owner, threadId, agentName: agent.name }),
    [agent.name, bridge, owner, paged, threadId])
  const openResult = (messageId: string) => {
    openMessage(messageId).then((found) => {
      if (!found) toast.error('That message is no longer in this thread.')
    }, (error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t open that message. Try again.'))
  }

  return (
    <RoomTranscriptProvider value={transcript}>
    <AppScreenShell
      contentClassName="flex min-h-0"
      {...panel}
      rightPanelOpen={Boolean(panel?.rightPanel)}
      rightPanelOverlayLabel="Thread panel"
    >
      <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col">
        <AppScreenHeader
          title={thread.title}
          breadcrumbs={[{ label: agent.name, leading: <AgentCreature agent={agent} size={22} isDefault={agent.isDefault} working={running} /> }]}
          actions={(
            <div className="flex items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Thread options"><MoreHorizontal size={16} /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {canSearch ? (
                    <DropdownMenuItem onSelect={() => setSearchOpen(true)} className="gap-2 text-xs">
                      <Search size={14} strokeWidth={1.75} />
                      Search in thread
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => setDeleting(true)} className="gap-2 text-xs text-destructive">
                    <Trash2 size={14} strokeWidth={1.75} />
                    Delete from this computer
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {headerActions}
            </div>
          )}
        />
        <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex min-h-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">
            {hasContentBelow || hasGap ? (
              <Button
                variant="ghost"
                type="button"
                onClick={showEnd}
                className="absolute bottom-4 left-1/2 z-10 h-auto -translate-x-1/2 rounded-full bg-(--surface-elevated) px-3 py-1.5 text-xs font-medium text-(--foreground) shadow-lg transition-colors hover:bg-(--surface-subtle)"
              >
                Jump to latest ↓
              </Button>
            ) : null}
            <div ref={listRef} onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden px-3 sm:px-4">
              <div className={`mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 py-6 ${started ? '' : 'justify-center'}`}>
                {started ? null : (
                  <ConversationEmptyHero
                    avatar={<AgentCreature agent={agent} isDefault={agent.isDefault} size={64} animated />}
                    title={agent.name}
                    description={agent.description}
                  />
                )}
                {hasOlder ? <LoadMessages label="earlier" loading={loading === 'older'} onLoad={() => load('older')} /> : null}
                <NearbyRows scrollerRef={listRef}>
                {shownRows.map(({ key, message, continues, rest, more }, index) => (
                  <Fragment key={key}>
                    {index === gapBefore ? <LoadMessages label="newer" loading={loading === 'newer'} onLoad={() => load('newer')} /> : null}
                    <PrivateRow message={message} keep={index >= rows.length - 2} highlighted={message.id === highlighted}>
                      {rest?.before ? more : null}
                      {message.role === 'user' ? <PrivateUserMessage message={message} /> : (
                        <PrivateAgentMessage message={message} agent={agent} continues={continues}
                          streaming={running && index === rows.length - 1}
                          latest={index === rows.length - 1}
                          onApprove={(id, approved) => void addToolApprovalResponse({ id, approved })} />
                      )}
                      {rest?.before ? null : more}
                    </PrivateRow>
                  </Fragment>
                ))}
                </NearbyRows>
                {status === 'error' && chat.error ? <p role="alert" className="text-sm text-destructive">{chat.error.message}</p> : null}
                <div ref={spacerRef} aria-hidden className="shrink-0" />
              </div>
            </div>
          </div>
          {!model.loading && !model.resolved
            ? <AddKeyNotice text={`${agent.name} uses ${model.modelName}. ${model.notice}`} />
            : null}
          <ChatComposer
            mode="chat"
            surface={{ hideModeMenu: true, hideGenerationModes: true, textOnly: true, placeholder: 'What do you want to get done?' }}
            emptyState={{ showCenteredEmptyChat: false, greetingLine: '' }}
            attachments={{
              attachedImages: [], setAttachedImages: NOOP, pendingChatDocuments: [], removePendingDocument: NOOP,
              attachmentError: null, fileInputRef: { current: null }, docInputRef: { current: null },
              onAddImages: NOOP, onAddDocumentsFromPicker: NOOP, onOpenAttachmentPreview: NOOP, onOpenFilePreview: NOOP,
            }}
            runtime={{
              composerNotice: null, isSendBlocked: !turnSettings, isActiveLoading: running, isTemporaryChat: false,
              blockedComposerContent: null, afterComposerContent: footer,
            }}
            inputState={{
              replyContext: null, setReplyContext: NOOP, textareaRef, input, inputRevision,
              onInputChange: setInput, onMentionsChange: NOOP, onPaste: NOOP, hasComposerText: Boolean(input.trim()),
            }}
            toolState={{
              selectedToolIds: [],
              memoryEnabled: false, capabilities: { ...capabilities, memory: false, vectorSearch: false },
              onToggleTool: NOOP, onToggleMemory: NOOP, onRemoveTool: NOOP,
            }}
            modeState={{
              generationChip: null, setGenerationChip: NOOP, showModeMenu: false,
              setShowModeMenu: NOOP, modeMenuRef: { current: null }, onNavigateMode: NOOP,
            }}
            actions={{
              onStop: () => {
                void stop()
                // Also when this page isn't reading the reply, or is between two messages of it.
                if (hostRunning) void bridge.call('localThreads.stop', { owner, threadId }).catch(NOOP)
              },
              onSend: send,
            }}
          />
        </AppScreenBody>
      </div>
      {canSearch ? <ThreadSearchDialog open={searchOpen} onOpenChange={setSearchOpen} search={search} onOpenResult={openResult} /> : null}
      <ConfirmDialog
        isOpen={deleting}
        title="Delete this thread?"
        description="It is removed from this computer. Private threads have no other copy, so this can’t be undone."
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeleting(false)
          void bridge.call('localThreads.delete', { owner, threadId }).then(() => {
            router.replace(`${window.location.pathname}?agent=${encodeURIComponent(thread.agentId)}`)
          }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t delete the thread.'))
        }}
      />
    </AppScreenShell>
    </RoomTranscriptProvider>
  )
}

/** Loads by itself as the reader gets near; the button is for the keyboard, and to try again. */
function LoadMessages({ label, loading, onLoad }: { label: 'earlier' | 'newer'; loading: boolean; onLoad(): void }) {
  return (
    <div className="flex justify-center">
      <Button variant="ghost" size="sm" type="button" disabled={loading} onClick={onLoad}>
        {loading ? `Loading ${label} messages…` : `Load ${label} messages`}
      </Button>
    </div>
  )
}

/** Loads the next part of a message too large to load at once. It sits where that part will appear, or below. */
function ShowMore({ bytes, loading, onLoad }: { bytes: number; loading: boolean; onLoad(): void }) {
  return (
    <div className="flex justify-center py-1">
      <Button variant="ghost" size="sm" type="button" disabled={loading} onClick={onLoad}>
        {loading ? 'Loading…' : `Show more of this message (${formatBytes(bytes)} left)`}
      </Button>
    </div>
  )
}

function AddKeyNotice({ text }: { text: string }) {
  const router = useRouter()
  return (
    <div className="mx-auto w-full max-w-[896px] px-3 lg:px-0">
      <div role="note" className="mx-3 mb-1 flex items-center gap-3 rounded-xl border border-(--border) bg-(--surface-subtle) px-3 py-2 sm:mx-4">
        <KeyRound size={14} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-(--muted)">{text}</p>
        <Button variant="ghost" size="xs" className="shrink-0 text-xs" onClick={() => router.push('/app/settings?section=desktop')}>Set up</Button>
      </div>
    </div>
  )
}

/** Renders a message only near the screen. The live exchange always stays. */
function PrivateRow({ message, keep, highlighted, children }: {
  message: UIMessage
  keep: boolean
  highlighted: boolean
  children: ReactNode
}) {
  const rowProps = { id: roomMessageDomId(message.id), 'data-room-message': message.id }
  const text = message.parts.find((part) => part.type === 'text')?.text ?? ''
  return (
    <NearbyRow rowProps={rowProps} label={text.slice(0, ROW_LABEL_CHARS) || 'Message'} keep={keep}>
      <div {...rowProps} className={highlighted ? 'rounded-xl ring-2 ring-(--foreground) ring-offset-4 ring-offset-(--background)' : undefined}>{children}</div>
    </NearbyRow>
  )
}

function PrivateUserMessage({ message }: { message: UIMessage }) {
  const text = message.parts.map((part) => part.type === 'text' ? part.text : '').join('\n').trim()
  if (!text) return null
  return (
    <div className="flex justify-end">
      <div className="flex min-w-0 max-w-[min(92%,36rem)] flex-col items-end sm:max-w-[75%]">
        <UserMessageBubble className="ml-auto max-w-full" contentClassName="whitespace-normal">
          <MarkdownMessage text={text} isStreaming={false} />
        </UserMessageBubble>
      </div>
    </div>
  )
}

function PrivateAgentMessage({ message, agent, continues, streaming, latest, onApprove }: {
  message: UIMessage
  agent: WorkspaceAgentLike
  /** The same reply as the row above, so it has no avatar or name of its own. */
  continues: boolean
  streaming: boolean
  /** Only the latest reply can still be waiting; an approval a newer message passed by can no longer be answered. */
  latest: boolean
  onApprove(id: string, approved: boolean): void
}) {
  const blocks = useMemo(() => buildAssistantVisualSequence(message.parts), [message.parts])
  const pending = latest ? pendingPrivateApprovals(message) : []
  // While it waits for the person, the agent isn't working.
  const working = streaming && pending.length === 0
  return (
    <div className="flex gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden>
        {continues ? null : <AgentCreature agent={agent} size={32} isDefault={agent.isDefault} animated={working} working={working} />}
      </span>
      <div className="min-w-0 flex-1">
        {continues ? null : <p className="mb-0.5 text-[13px] font-medium text-(--foreground)">{agent.name}</p>}
        <AssistantVisualBlocks
          blocks={blocks}
          blockKeyPrefix={message.id}
          markdownKeyPrefix={message.id}
          isStreaming={streaming}
          isTextStreaming={streaming}
          suppressTypingIndicator
          onOpenDraft={NOOP}
          onCreateAutomationDraft={NOOP}
        />
        {working
          ? <ExchangeLoadingState presentation={responseLoadingPresentation(undefined, true, blocks).loadingPresentation} blocks={blocks} />
          : null}
        {pending.length ? (
          <ToolApproval
            className="mt-2"
            requests={pending}
            onDecide={onApprove}
            onDecideAll={(approved) => { for (const request of pending) onApprove(request.id, approved) }}
          />
        ) : null}
      </div>
    </div>
  )
}

/** This computer, the folder and Cloud sync, under the message box. The folder and sync are fixed after the first message. */
function PrivateThreadFooter({ bridge, thread, started, busy, onFolder }: {
  bridge: DesktopBridge
  thread: LocalThread
  started: boolean
  busy: boolean
  onFolder(folder: string | null): void | Promise<void>
}) {
  const thisComputer = useThisComputer(thread.workspaceId)
  const switcher = usePrivateThreadSwitch(thread.workspaceId)
  const folderLabelText = thread.folder ? folderName(thread.folder) : 'Overlay Files'
  const fixed = (icon: ReactNode, label: string) => (
    <span title="Set when the thread started" className="inline-flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-[11px] text-(--muted-light)">
      {icon}<span className="truncate">{label}</span>
    </span>
  )
  if (started) {
    return (
      <>
        {fixed(<Laptop size={12} strokeWidth={1.75} className="shrink-0" />, 'This computer')}
        {fixed(<Folder size={12} strokeWidth={1.75} className="shrink-0" />, folderLabelText)}
        <span className="flex-1" />
        <NotSyncedLabel />
      </>
    )
  }
  const folders = thisComputer.folders.filter((path) => path !== thread.folder)
  return (
    <>
      {fixed(<Laptop size={12} strokeWidth={1.75} className="shrink-0" />, 'This computer')}
      <FolderMenu
        label={folderLabelText}
        disabled={busy}
        items={[
          { key: 'files', title: 'Overlay Files', selected: !thread.folder, onSelect: () => void onFolder(null) },
          ...(thread.folder ? [thread.folder, ...folders] : folders).map((path) => ({
            key: path, title: folderName(path), ...folderPlace({ source: 'mac', path }),
            selected: path === thread.folder, onSelect: () => void onFolder(path),
          })),
        ]}
        onChoose={() => {
          // The system folder dialog; choosing a folder there is the person's consent to work in it.
          void bridge.call('localComputer.chooseFolder', undefined).then((chosen) => { if (chosen) void onFolder(chosen.path) }).catch(NOOP)
        }}
      />
      <span className="flex-1" />
      <CloudSyncChoice
        synced={false}
        disabled={busy || switcher.switching || !thisComputer.environmentId}
        onChoose={() => void switcher.makeSynced({ agentId: thread.agentId, threadId: thread.id, folder: thread.folder, environmentId: thisComputer.environmentId })}
      />
    </>
  )
}
