'use client'

import { openSettings } from '@/shared/app/settings-location'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useChat } from '@ai-sdk/react'
import type { UIMessage } from 'ai'
import { CloudOff, KeyRound, MoreHorizontal, Search, Trash2, Undo2 } from 'lucide-react'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { AppScreenBody, AppScreenHeader, AppScreenShell, type AppScreenShellProps } from '@overlay/modules-react/shell'
import type { WorkspaceAgentLike } from './private-thread-types'
import { AgentCreature } from '@/components/orb/Creature'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages, useLocalThreadsBridge, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { STREAM_RENDER_THROTTLE_MS } from '@/shared/chat/transcript-limits'
import { useComposerQueue, useComposerQueueControls } from '../chat/useComposerQueue'
import { ChatComposer } from '../ChatComposer'
import { useChatAttachments } from '../useChatAttachments'
import { useChatMentions } from '../use-chat-mentions'
import { privateComposer, privateTurnMessage, privateTurnSettings, usePrivateFileDrop, usePrivateThreadFeatures } from './private-turn'
import { ChatDropOverlay } from '../ChatDropOverlay'
import { useSwitchDraft, useThreadSwitchReady } from '@/components/desktop/ThreadSwitchBoundary'
import { PrivateThreadFooter } from './PrivateThreadFooter'
import { NearbyRows } from '../timeline/NearbyRow'
import { ThreadSearchDialog } from '../timeline/ThreadSearchDialog'
import { ConversationEmptyHero } from '../ConversationEmptyHero'
import type { MentionInputHandle } from '../chat-interface/MentionInput'
import { useFocusComposerOnOpen, useSlashFocusesComposer } from '../chat/useComposerFocus'
import { useLocalThreadSync } from './useLocalThreadSync'
import { SyncedThreadCopy } from './SyncedThreadCopy'
import { EarlierParts, MoveStatus, movedToComputerText } from './MovedThreadParts'
import { folderName } from '@/components/desktop/this-computer'
import { DesktopChatTransport, TurnNotSentError } from './desktop-chat-transport'
import { createAnswerContinuation, privateApprovalMode, privateThreadWindowRows, privateTranscript, waitsForPerson, withUnsavedAsk } from './private-thread-view'
import { userMessageContent } from './private-message-files'
import { LoadMessages, PrivateAgentMessage, PrivateRow, PrivateUserMessage, ShowMore } from './PrivateThreadRows'
import { privateThreadSearch } from './search-private-thread'
import { usePrivateThreadScroll } from './usePrivateThreadScroll'
import { useShortenedMessages } from './useShortenedMessages'
import { readPrivateThread, usePrivateThreadWindow, type LoadedThread } from './usePrivateThreadWindow'
import { usePrivateModel } from './usePrivateModel'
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
  const { chromeLocal, localMcp, questions, canUndo, fullComposer } = usePrivateThreadFeatures(paged)
  const [memoryEnabled, setMemoryEnabled] = useState(true)
  const attachments = useChatAttachments()
  const thisComputer = useThisComputer(owner.workspaceId)
  const environmentId = thisComputer.environmentId
  const sync = useLocalThreadSync({ bridge, owner, thread, environmentId, enabled: paged })
  const model = usePrivateModel(bridge, keys, agent.modelId, owner.workspaceId)
  const resolvedModel = model.resolved
  const approvalMode = privateApprovalMode(agent)
  const turnSettings = useMemo(
    () => privateTurnSettings({ model: resolvedModel, agent, approvalMode, chromeLocal, localMcp, questions, memoryOff: fullComposer && !memoryEnabled }),
    [agent, approvalMode, fullComposer, chromeLocal, localMcp, memoryEnabled, questions, resolvedModel],
  )
  // One transport per thread; it sends with the model chosen at send time.
  const [transport] = useState(() => new DesktopChatTransport({ bridge, owner, threadId, paged }))
  useEffect(() => { transport.applySettings(turnSettings) }, [transport, turnSettings])
  const [continuation] = useState(createAnswerContinuation)
  // useChat reports transport rejection through onError and resolves sendMessage even on failure.
  const queuedSend = useRef<{ rejection?: TurnNotSentError } | null>(null)
  const chat = useChat({
    id: threadId,
    messages: initial.messages,
    transport,
    throttle: STREAM_RENDER_THROTTLE_MS,
    sendAutomaticallyWhen: continuation.shouldContinue,
    onError: (error) => {
      toast.error(error.message || 'The model call failed.')
      if (error instanceof TurnNotSentError) {
        if (queuedSend.current) queuedSend.current.rejection = error
        else if (paged) restoreUnsentRef.current(error.unsent)
      }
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

  useThreadSwitchReady(true)
  const [input, setInput] = useState(useSwitchDraft() ?? '')
  const [inputRevision, setInputRevision] = useState(0)
  const textareaRef = useRef<MentionInputHandle | null>(null)
  useSlashFocusesComposer(textareaRef)
  useFocusComposerOnOpen(textareaRef, threadId)
  const { attachedImages, pendingChatDocuments, clearAttachments } = attachments
  // The same @ picker as a cloud thread: people and agents, plus files, skills, apps and chats.
  const { mentions, setMentions, handleMentionsChange, mentionCategories } = useChatMentions({ activeWorkspaceId: owner.workspaceId })
  const clearDraft = useCallback(() => {
    setInput('')
    setMentions([])
    setInputRevision((value) => value + 1)
  }, [setMentions])
  const stopTurn = () => {
    void stop()
    // Also stop a turn reopened from disk or between streamed messages.
    if (hostRunning) void bridge.call('localThreads.stop', { owner, threadId }).catch(NOOP)
  }
  const latest = messages.at(-1)
  const waiting = latest?.role === 'assistant' && waitsForPerson(latest)
  const queue = useComposerQueue({
    scope: { workspaceId: owner.workspaceId, conversationId: `${owner.userId}:${threadId}` },
    running,
    ready: Boolean(turnSettings) && !waiting,
    stop: stopTurn,
    send: async ({ text, mentions }) => {
      const turn = privateTurnMessage(text, [], [], mentions)
      if (!turn || turn === 'uploading') return false
      showLatest()
      const attempt: { rejection?: TurnNotSentError } = {}
      queuedSend.current = attempt
      try {
        await sendMessage(turn)
      } finally {
        queuedSend.current = null
      }
      if (!attempt.rejection) return true
      // Remove the optimistic message, leaving any newer draft alone. Don't retry a saved turn.
      const id = attempt.rejection.unsent?.id
      try {
        const saved = await refresh()
        return saved.messages.some(message => message.id === id)
      } catch {
        setMessages(current => current.filter(message => message.id !== id))
        return false
      }
    },
  })
  const controls = useComposerQueueControls({
    queue, running, clearDraft,
    readDraft: () => ({ text: input, mentions }),
    loadDraft: draft => {
      setInput(draft.text)
      setMentions(draft.mentions)
      setInputRevision(value => value + 1)
      textareaRef.current?.focus()
    },
    blockedReason: () => attachedImages.length || pendingChatDocuments.length
      ? 'Only text and mentions can wait in the queue. Send attachments when the response finishes.'
      : null,
    notify: message => toast.message(message),
  })
  const send = useCallback(() => {
    if (running || !turnSettings) return
    const turn = privateTurnMessage(input, attachedImages, pendingChatDocuments, mentions)
    if (turn === 'uploading') {
      toast.message('Wait for the files to finish uploading.')
      return
    }
    if (!turn) return
    clearDraft()
    clearAttachments()
    showLatest()
    void sendMessage(turn)
  }, [attachedImages, clearAttachments, clearDraft, input, mentions, pendingChatDocuments, running, sendMessage, showLatest, turnSettings])
  // A message the desktop app didn't take isn't in the thread, so it goes back in the box instead of only looking sent.
  const restoreUnsent = useCallback((unsent: UIMessage | undefined) => {
    const putBack = () => {
      const text = unsent ? userMessageContent(unsent).text : ''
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
  const started = threadStarted(rows.length, thread)
  const composer = privateComposer({ full: fullComposer, attachments, input, memoryEnabled, capabilities })
  const drop = usePrivateFileDrop(fullComposer, attachments)
  const footer = (
    <PrivateThreadFooter
      draft={input}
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
      <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col" {...drop.dropZoneProps}>
        {drop.dragging ? <ChatDropOverlay /> : null}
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
                <MovedFromCloud workspaceId={owner.workspaceId} conversationId={thread.continues} hidden={hasOlder} agent={agent}
                  computerName={thisComputer.name} folder={thread.folder} synced={sync.synced} />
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
            surface={{ hideModeMenu: true, hideGenerationModes: true, textOnly: !fullComposer, placeholder: 'What do you want to get done?', mentionCategories }}
            emptyState={{ showCenteredEmptyChat: false, greetingLine: '' }}
            attachments={composer.attachments}
            runtime={{
              composerNotice: null, isSendBlocked: !turnSettings, isActiveLoading: running, isTemporaryChat: false,
              blockedComposerContent: null, afterComposerContent: footer,
            }}
            inputState={{
              replyContext: null, setReplyContext: NOOP, textareaRef, input, inputRevision,
              onInputChange: setInput, onMentionsChange: handleMentionsChange, onPaste: composer.onPaste, hasComposerText: composer.hasText,
            }}
            toolState={{
              selectedToolIds: [], memoryEnabled: composer.memoryEnabled, capabilities: composer.capabilities,
              onToggleTool: NOOP, onToggleMemory: () => setMemoryEnabled((current) => !current), onRemoveTool: NOOP,
              // A thread on this computer can't take a tool request yet, so the + menu shows none.
              canRequestTools: false,
            }}
            modeState={{
              generationChip: null, setGenerationChip: NOOP, showModeMenu: false,
              setShowModeMenu: NOOP, modeMenuRef: { current: null }, onNavigateMode: NOOP,
            }}
            queue={controls}
            actions={{
              onStop: () => { queue.pause(); stopTurn() },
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

/** A thread moved here from the cloud started there, so its folder is already set. */
function threadStarted(messageCount: number, thread: { continues?: string | null }): boolean {
  return messageCount > 0 || Boolean(thread.continues)
}

/** The cloud part of a thread that moved here, and the line that marks the move, above its first message here. */
function MovedFromCloud({ workspaceId, conversationId, hidden, agent, computerName, folder, synced }: {
  workspaceId: string
  conversationId: string | null | undefined
  /** Older messages here aren't loaded yet. */
  hidden: boolean
  agent: WorkspaceAgentLike
  computerName: string | null
  folder: string | null
  synced: boolean | null
}) {
  if (!conversationId || hidden) return null
  return (
    <>
      <EarlierParts workspaceId={workspaceId} last={{ kind: 'cloud', id: conversationId }} agent={agent} />
      <MoveStatus text={movedToComputerText({ computerName, folderName: folder ? folderName(folder) : null, synced })} />
    </>
  )
}

function AddKeyNotice({ text }: { text: string }) {
  return (
    <div className="mx-auto w-full max-w-[896px] px-3 lg:px-0">
      <div role="note" className="mx-3 mb-1 flex items-center gap-3 rounded-xl border border-(--border) bg-(--surface-subtle) px-3 py-2 sm:mx-4">
        <KeyRound size={14} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-(--muted)">{text}</p>
        <Button variant="ghost" size="xs" className="shrink-0 text-xs" onClick={() => openSettings('/app/settings?section=desktop')}>Set up</Button>
      </div>
    </div>
  )
}
