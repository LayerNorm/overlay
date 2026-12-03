'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useChat } from '@ai-sdk/react'
import type { UIMessage } from 'ai'
import { CloudOff, Folder, KeyRound, Laptop, MoreHorizontal, Search, Trash2, Undo2 } from 'lucide-react'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { AppScreenBody, AppScreenHeader, AppScreenShell, type AppScreenShellProps } from '@overlay/modules-react/shell'
import type { LocalThread, WorkspaceAgentLike } from './private-thread-types'
import { AgentCreature } from '@/components/orb/Creature'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages, useLocalThreadsBridge, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { STREAM_RENDER_THROTTLE_MS } from '@/shared/chat/transcript-limits'
import { agentToolCapabilities } from '@/shared/agents/tool-groups'
import { folderName } from '@/components/desktop/this-computer'
import { ChatComposer } from '../ChatComposer'
import { useChatAttachments } from '../useChatAttachments'
import { filesNote } from './private-message-files'
import { NearbyRows } from '../timeline/NearbyRow'
import { ThreadSearchDialog } from '../timeline/ThreadSearchDialog'
import { ConversationEmptyHero } from '../ConversationEmptyHero'
import type { MentionInputHandle } from '../chat-interface/MentionInput'
import { FolderMenu, folderPlace, RunsOnMenu } from '../ComposerMenus'
import { SyncSwitch } from './CloudSyncChoice'
import { useLocalThreadSync } from './useLocalThreadSync'
import { SyncedThreadCopy } from './SyncedThreadCopy'
import { DesktopChatTransport, TurnNotSentError, type PrivateTurnSettings } from './desktop-chat-transport'
import { createAnswerContinuation, privateApprovalMode, privateThreadWindowRows, privateTranscript, withUnsavedAsk } from './private-thread-view'
import { LoadMessages, PrivateAgentMessage, PrivateRow, PrivateUserMessage, ShowMore } from './PrivateThreadRows'
import { privateThreadSearch } from './search-private-thread'
import { usePrivateThreadScroll } from './usePrivateThreadScroll'
import { useShortenedMessages } from './useShortenedMessages'
import { readPrivateThread, usePrivateThreadWindow, type LoadedThread } from './usePrivateThreadWindow'
import { usePrivateModel } from './usePrivateModel'
import { usePrivateThreadSwitch } from './usePrivateThreadSwitch'
import { undoConfirmText, undoResultText, usePrivateThreadUndo } from './usePrivateThreadUndo'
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

  // Anywhere but its own computer, a synced thread can be read and continued in the cloud.
  if (!bridge || !owner || loaded === 'missing') {
    return (
      <SyncedThreadCopy workspaceId={workspaceId} threadId={threadId} agent={agent} headerActions={headerActions} panel={panel}
        fallback={<PrivateNotice title="This thread isn’t synced" body="It runs and is stored only on the computer it was started on. Open Overlay on that computer to read it, and turn on Sync there to read it anywhere." />} />
    )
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
  const desktopCapabilities = useDesktopBridge()?.info.capabilities
  const localMcp = desktopCapabilities?.includes('localMcp') ?? false
  const questions = paged && (desktopCapabilities?.includes('threadQuestions') ?? false)
  const canUndo = paged && (desktopCapabilities?.includes('threadUndo') ?? false)
  // The whole message box: images, documents in Overlay Files, and the Memory switch.
  const fullComposer = paged && (desktopCapabilities?.includes('threadComposer') ?? false)
  const [memoryEnabled, setMemoryEnabled] = useState(true)
  const attachments = useChatAttachments()
  const environmentId = useThisComputer(owner.workspaceId).environmentId
  const sync = useLocalThreadSync({ bridge, owner, thread, environmentId, enabled: paged })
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
    // Only a desktop app that can ask questions accepts the flag.
    ...(questions ? { questions: true } : {}),
    ...(fullComposer && !memoryEnabled ? { memory: false } : {}),
  } : null, [agent.allowedToolIds, agent.instructions, agent.name, approvalMode, fullComposer, localMcp, memoryEnabled, questions, resolvedModel])
  // One transport per thread; it sends with the model chosen at send time.
  const [transport] = useState(() => new DesktopChatTransport({ bridge, owner, threadId, paged }))
  useEffect(() => { transport.applySettings(turnSettings) }, [transport, turnSettings])
  const [continuation] = useState(createAnswerContinuation)
  const chat = useChat({
    id: threadId,
    messages: initial.messages,
    transport,
    throttle: STREAM_RENDER_THROTTLE_MS,
    sendAutomaticallyWhen: continuation.shouldContinue,
    onError: (error) => {
      toast.error(error.message || 'The model call failed.')
      if (paged && error instanceof TurnNotSentError) restoreUnsentRef.current(error.unsent)
    },
    onFinish: () => transport.continueReply(() => resumeRef.current()),
  })
  const { messages, status, sendMessage, stop, setMessages, addToolApprovalResponse, addToolOutput, resumeStream } = chat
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
  const { attachedImages, pendingChatDocuments, clearAttachments } = attachments
  const send = useCallback(() => {
    const text = input.trim()
    const documents = pendingChatDocuments.filter((document) => document.status === 'ready')
    if (running || !turnSettings) return
    if (!text && attachedImages.length === 0 && documents.length === 0) return
    if (pendingChatDocuments.some((document) => document.status === 'uploading')) {
      toast.message('Wait for the files to finish uploading.')
      return
    }
    setInput('')
    setInputRevision((value) => value + 1)
    clearAttachments()
    showLatest()
    // Documents are uploaded to Overlay Files, like a cloud thread's; the agent reads them with its Files tools.
    const note = filesNote(documents)
    void sendMessage({
      text: [text, note].filter(Boolean).join('\n\n'),
      files: attachedImages.map((image) => ({ type: 'file' as const, mediaType: image.mimeType, filename: image.name, url: image.dataUrl })),
    })
  }, [attachedImages, clearAttachments, input, pendingChatDocuments, running, sendMessage, showLatest, turnSettings])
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
      sync={sync}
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
  const undo = usePrivateThreadUndo({ bridge: canUndo ? bridge : null, owner, threadId, running })
  const [undoing, setUndoing] = useState(false)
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
                  {undo.checkpoint ? (
                    <DropdownMenuItem disabled={running} onSelect={() => setUndoing(true)} className="gap-2 text-xs">
                      <Undo2 size={14} strokeWidth={1.75} />
                      Undo last file changes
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
                          onApprove={(id, approved) => { continuation.answered(); void addToolApprovalResponse({ id, approved }) }}
                            onAnswer={(toolCallId, answer) => {
                              continuation.answered()
                              void addToolOutput({ tool: 'harness_report_blocker', toolCallId, output: { answer } })
                            }} />
                      )}
                      {rest?.before ? null : more}
                    </PrivateRow>
                  </Fragment>
                ))}
                </NearbyRows>
                {/* Indented past the 36px avatar and 10px gap so it lines up with the reply text. */}
                {status === 'error' && chat.error ? <p role="alert" className="pl-[46px] text-sm text-destructive">{chat.error.message}</p> : null}
                <div ref={spacerRef} aria-hidden className="shrink-0" />
              </div>
            </div>
          </div>
          {!model.loading && !model.resolved
            ? <AddKeyNotice text={`${agent.name} uses ${model.modelName}. ${model.notice}`} />
            : null}
          <ChatComposer
            mode="chat"
            surface={{ hideModeMenu: true, hideGenerationModes: true, textOnly: !fullComposer, placeholder: 'What do you want to get done?' }}
            emptyState={{ showCenteredEmptyChat: false, greetingLine: '' }}
            attachments={fullComposer ? {
              attachedImages, setAttachedImages: attachments.setAttachedImages, pendingChatDocuments,
              removePendingDocument: attachments.removePendingDocument, attachmentError: attachments.attachmentError,
              fileInputRef: attachments.fileInputRef, docInputRef: attachments.docInputRef,
              onAddImages: attachments.addImages, onAddDocumentsFromPicker: attachments.addDocumentsFromPicker,
              onOpenAttachmentPreview: NOOP, onOpenFilePreview: NOOP,
            } : {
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
              onInputChange: setInput, onMentionsChange: NOOP, onPaste: fullComposer ? attachments.handlePaste : NOOP,
              hasComposerText: Boolean(input.trim()) || (fullComposer && (attachedImages.length > 0 || pendingChatDocuments.length > 0)),
            }}
            toolState={{
              selectedToolIds: [],
              memoryEnabled: fullComposer && memoryEnabled,
              capabilities: fullComposer ? capabilities : { ...capabilities, memory: false, vectorSearch: false },
              onToggleTool: NOOP, onToggleMemory: () => setMemoryEnabled((current) => !current), onRemoveTool: NOOP,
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
        isOpen={undoing && Boolean(undo.checkpoint)}
        title="Undo the last file changes?"
        description={undo.checkpoint ? undoConfirmText(undo.checkpoint.files, agent.name) : ''}
        confirmLabel="Undo changes"
        onCancel={() => setUndoing(false)}
        onConfirm={() => {
          setUndoing(false)
          void undo.run().then((result) => {
            if (result) toast.success(undoResultText(result))
            else toast.error('Those changes were already undone, or a later turn changed files.')
          }, (error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t undo the changes.'))
        }}
      />
      <ConfirmDialog
        isOpen={deleting}
        title="Delete this thread?"
        description={sync.synced
          ? 'It is removed from this computer, and its synced copy is deleted. This can’t be undone.'
          : 'It is removed from this computer. It isn’t synced, so it has no other copy and this can’t be undone.'}
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeleting(false)
          void bridge.call('localThreads.delete', { owner, threadId }).then(() => {
            // Its synced copy goes with it.
            if (sync.synced) void sync.turnOff()
            router.replace(`${window.location.pathname}?agent=${encodeURIComponent(thread.agentId)}`)
          }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t delete the thread.'))
        }}
      />
    </AppScreenShell>
    </RoomTranscriptProvider>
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

/**
 * Where the thread runs, its folder and the Sync switch, under the message box. Where it runs and its folder are fixed
 * after the first message; Sync can be turned on or off at any time.
 */
function PrivateThreadFooter({ bridge, thread, started, busy, sync, onFolder }: {
  bridge: DesktopBridge
  thread: LocalThread
  started: boolean
  busy: boolean
  sync: ReturnType<typeof useLocalThreadSync>
  onFolder(folder: string | null): void | Promise<void>
}) {
  const router = useRouter()
  const thisComputer = useThisComputer(thread.workspaceId)
  const switcher = usePrivateThreadSwitch(thread.workspaceId)
  const folderLabelText = thread.folder ? folderName(thread.folder) : 'No folder'
  const fixed = (icon: ReactNode, label: string) => (
    <span title="Set when the thread started" className="inline-flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-[11px] text-(--muted-light)">
      {icon}<span className="truncate">{label}</span>
    </span>
  )
  const syncSwitch = sync.synced === null ? null : (
    <SyncSwitch synced={sync.synced} folder={thread.folder} disabled={sync.changing}
      onTurnOn={(choice) => void sync.turnOn(choice)} onTurnOff={() => void sync.turnOff()} />
  )
  if (started) {
    return (
      <>
        {fixed(<Laptop size={12} strokeWidth={1.75} className="shrink-0" />, 'This computer')}
        {fixed(<Folder size={12} strokeWidth={1.75} className="shrink-0" />, folderLabelText)}
        <span className="flex-1" />
        {syncSwitch}
      </>
    )
  }
  const folders = thisComputer.folders.filter((path) => path !== thread.folder)
  return (
    <>
      <RunsOnMenu
        label="This computer"
        local
        disabled={busy || switcher.switching}
        computerName={thisComputer.name}
        canRunHere
        hasCloud
        onThisComputer={NOOP}
        onCloud={() => void switcher.moveToCloud({ agentId: thread.agentId, threadId: thread.id })}
        onSettings={() => router.push('/app/settings?section=computers')}
      />
      <FolderMenu
        label={folderLabelText}
        disabled={busy}
        items={[
          { key: 'none', title: 'No folder', selected: !thread.folder, onSelect: () => void onFolder(null) },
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
      {syncSwitch}
    </>
  )
}
