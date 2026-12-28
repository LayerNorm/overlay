'use client'

import { AttachmentPreviewDialog } from '@overlay/chat-react'
import { useChatPanels } from '../chat/useChatPanels'
import { useChatShellPanels } from '../chat/useChatShellPanels'
import { AttachmentViewer } from '../DirectMessageExperience.parts'
import { openSettings } from '@/shared/app/settings-location'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useRouter } from 'next/navigation'
import { useChat } from '@ai-sdk/react'
import { CloudOff, KeyRound, MoreHorizontal, Search, Trash2, Undo2 } from 'lucide-react'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { AppScreenBody, AppScreenShell, type AppScreenShellProps } from '@overlay/modules-react/shell'
import type { WorkspaceAgentLike } from './private-thread-types'
import { AgentCreature } from '@/components/orb/Creature'
import { FLOATING_BAR_INSET, FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { AgentThreadHeader, type AgentPanelControl } from '../AgentThreadHeader'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages, useLocalThreadsBridge, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { STREAM_RENDER_THROTTLE_MS } from '@/shared/chat/transcript-limits'
import { usePrivateComposer } from './usePrivateComposer'
import { completedReply } from '../chat/reply-suggestions'
import { ChatComposer } from '../ChatComposer'
import { useChatAttachments } from '../useChatAttachments'
import { privateComposer, privateTurnSettings, usePrivateFileDrop, usePrivateThreadFeatures } from './private-turn'
import { ChatDropOverlay } from '../ChatDropOverlay'
import { savedFolderChange } from '@/shared/agents/folder-changes'
import { localPathName } from '@/shared/agents/local-paths'
import { PrivateThreadFooter } from './PrivateThreadFooter'
import { NearbyRows } from '../timeline/NearbyRow'
import { ThreadSearchDialog } from '../timeline/ThreadSearchDialog'
import { ConversationEmptyHero } from '../ConversationEmptyHero'
import { useLocalThreadSync } from './useLocalThreadSync'
import { SyncedThreadCopy } from './SyncedThreadCopy'
import { EarlierParts, MoveStatus, movedToComputerText, FolderChangeLine } from './MovedThreadParts'
import { folderName } from '@/components/desktop/this-computer'
import { DesktopChatTransport, TurnNotSentError } from './desktop-chat-transport'
import { createAnswerContinuation, joinedReply, privateApprovalMode, privateThreadWindowRows, privateTranscript, withUnsavedAsk } from './private-thread-view'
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
export function PrivateThreadExperience({ threadId, workspaceId, agent: savedAgent, permissionDraft, agentPanel, panel }: {
  threadId: string
  workspaceId: string
  agent: WorkspaceAgentLike
  /** The panel's Permissions, which may not be saved yet. */
  permissionDraft: { dirty: boolean; permissionMode: 'ask' | 'auto' }
  agentPanel: AgentPanelControl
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
      <SyncedThreadCopy workspaceId={workspaceId} threadId={threadId} agent={agent} agentPanel={agentPanel} panel={panel}
        fallback={<PrivateNotice title="This thread isn’t synced" body="It runs and is stored only on the computer it was started on. Open Overlay on that computer to read it, and turn on Sync there to read it anywhere." />} />
    )
  }
  if (!loaded) return null
  return <PrivateThreadView key={threadId} bridge={bridge} owner={owner} paged={paged} agent={agent} initial={loaded} agentPanel={agentPanel} panel={panel} />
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

function usePrivateThreadPanels(panel?: PrivateThreadPanel) {
  const previews = useChatPanels()
  const shell = useChatShellPanels({ ...previews, renderAttachmentViewer: AttachmentViewer })
  const activePanel = shell.shellRightPanel ? {
    rightPanel: shell.shellRightPanel,
    rightPanelWidth: shell.shellRightPanelWidth,
    onRightPanelClose: shell.shellRightPanelClose,
    onRightPanelResize: shell.shellRightPanelResize,
  } : panel
  return { previews, activePanel, dialogOpen: Boolean(previews.attachmentPreview && previews.attachmentPreviewMode === 'dialog') }
}

function PrivateThreadView({ bridge, owner, paged, agent, initial, agentPanel, panel }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  /** The desktop app reads threads in pages. */
  paged: boolean
  agent: WorkspaceAgentLike
  initial: LoadedThread
  agentPanel: AgentPanelControl
  panel?: PrivateThreadPanel
}) {
  const router = useRouter()
  const { capabilities } = useOverlayCapabilities()
  const [thread, setThread] = useState(initial.thread)
  const threadId = thread.id
  const { keys } = useLocalModelKeys()
  const { chromeLocal, localMcp, questions, canUndo, canChangeFolder, fullComposer, openFiles } = usePrivateThreadFeatures(paged)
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
  const chat = useChat({
    id: threadId,
    messages: initial.messages,
    transport,
    throttle: STREAM_RENDER_THROTTLE_MS,
    sendAutomaticallyWhen: continuation.shouldContinue,
    onError: (error) => {
      toast.error(error.message || 'The model call failed.')
      if (error instanceof TurnNotSentError) restoreUnsentRef.current(error)
    },
    onFinish: () => transport.continueReply(() => resumeRef.current()),
  })
  const { messages, status, setMessages, addToolApprovalResponse, addToolOutput, resumeStream } = chat
  const resumeRef = useRef(resumeStream)
  const restoreUnsentRef = useRef<(error: TurnNotSentError) => void>(NOOP)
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

  const { input, inputRevision, textareaRef, setInput, handleMentionsChange, mentionCategories, controls, actions, restoreUnsent } = usePrivateComposer({
    bridge, owner, threadId, paged, chat, running, hostRunning, turnSettings, attachments, refresh, showLatest,
  })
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
    const more = row.messages.flatMap((message) => {
      const rest = shortened.rest(message.id)
      return rest ? [{ before: rest.before, node: (
        <ShowMore key={message.id} bytes={rest.bytes} loading={shortened.loading === message.id}
          onLoad={() => void shortened.loadMore(message.id)} />
      ) }] : []
    })
    return {
      key: row.key,
      ids: row.messages.map((message) => message.id),
      message: joinedReply(row.messages.map((message) => shortened.view(message))),
      before: more.filter((item) => item.before).map((item) => item.node),
      after: more.filter((item) => !item.before).map((item) => item.node),
      folderChange: savedFolderChange(row.messages.at(-1)!, localPathName),
    }
  })
  const started = threadStarted(rows.length, thread)
  const { previews, activePanel, dialogOpen } = usePrivateThreadPanels(panel)
  const composer = privateComposer({ previews, full: fullComposer, attachments, input, memoryEnabled, capabilities })
  const drop = usePrivateFileDrop(fullComposer, attachments)
  const footer = (
    <PrivateThreadFooter
      draft={input}
      bridge={bridge}
      thread={thread}
      started={started}
      canChangeFolder={canChangeFolder}
      busy={running}
      sync={sync}
      onFolder={async (folder) => {
        try {
          setThread((await bridge.call('localThreads.update', { owner, threadId, folder })).thread)
          // The line for the change is on the last message, so read it again.
          if (started) await refresh()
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
    <AttachmentPreviewDialog
      open={dialogOpen}
      preview={previews.attachmentPreview}
      onClose={previews.closeAttachmentPreview}
      onModeChange={previews.setAttachmentPreviewMode}
      renderViewer={AttachmentViewer}
    />
    <AppScreenShell
      contentClassName="flex min-h-0"
      {...activePanel}
      rightPanelOpen={Boolean(activePanel?.rightPanel)}
      rightPanelOverlayLabel="Thread panel"
    >
      <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col" {...drop.dropZoneProps}>
        {drop.dragging ? <ChatDropOverlay /> : null}
        <AgentThreadHeader
          {...agentPanel}
          title={thread.title}
          working={running}
          actions={(
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" aria-label="Thread options" className={FLOATING_BUTTON}><MoreHorizontal size={16} /></Button>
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
            <div ref={listRef} onScroll={onScroll} onClickCapture={(event) => openLocalFileLink(event, openFiles ? bridge : null)}
              className={`h-full overflow-y-auto overflow-x-hidden px-3 sm:px-4 ${FLOATING_BAR_INSET}`}>
              <div className={`mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 pb-6 pt-2 ${started ? '' : 'justify-center'}`}>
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
                {shownRows.map(({ key, ids, message, before, after, folderChange }, index) => (
                  <Fragment key={key}>
                    {index === gapBefore ? <LoadMessages label="newer" loading={loading === 'newer'} onLoad={() => load('newer')} /> : null}
                    <PrivateRow message={message} ids={ids} keep={index >= rows.length - 2} highlighted={highlighted !== null && ids.includes(highlighted)}>
                      {before}
                      {message.role === 'user' ? <PrivateUserMessage message={message} /> : (
                        <PrivateAgentMessage message={message} agent={agent}
                          streaming={running && index === rows.length - 1}
                          latest={index === rows.length - 1}
                          onApprove={(id, approved) => { continuation.answered(); void addToolApprovalResponse({ id, approved }) }}
                            onAnswer={(toolCallId, answer) => {
                              continuation.answered()
                              void addToolOutput({ tool: 'harness_report_blocker', toolCallId, output: { answer } })
                            }} />
                      )}
                      {after}
                    </PrivateRow>
                    <FolderChangeLine change={folderChange} />
                  </Fragment>
                ))}
                </NearbyRows>
                {/* Indented past the 36px avatar and 10px gap so it lines up with the reply text. */}
                {status === 'error' && chat.error ? <p role="alert" className="pl-[46px] text-sm text-destructive">{chat.error.message}</p> : null}
                <div ref={spacerRef} aria-hidden className="shrink-0" />
              </div>
            </div>
          </div>
          <ModelNotice name={agent.name} model={model} hidden={Boolean(agentPanel.blocked)} />
          <ChatComposer
            mode="chat"
            surface={{ hideModeMenu: true, hideGenerationModes: true, textOnly: !fullComposer, placeholder: 'What do you want to get done?', mentionCategories }}
            emptyState={{ showCenteredEmptyChat: false, greetingLine: '' }}
            attachments={composer.attachments}
            runtime={{
              followUp: !running && status === 'ready' ? completedReply(messages.at(-1)) : undefined,
              composerNotice: null, isSendBlocked: !turnSettings || Boolean(agentPanel.blocked), isActiveLoading: running, isTemporaryChat: false,
              blockedComposerContent: agentPanel.blocked, afterComposerContent: footer,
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
            actions={actions}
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
/** A reply's link to a file on this computer (`data-local-file`, from the markdown) opens through the desktop app. */
function openLocalFileLink(event: MouseEvent, bridge: DesktopBridge | null) {
  const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-local-file]') : null
  const path = anchor?.dataset.localFile
  if (!path) return
  event.preventDefault()
  event.stopPropagation()
  if (!bridge) {
    toast.error('Update the Overlay app to open files from replies.')
    return
  }
  bridge.call('localFiles.open', { path }).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : 'Couldn’t open that file.')
  })
}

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

/** Why this computer can't run the agent's model, unless the agent has no model at all and says so itself. */
function ModelNotice({ name, model, hidden }: { name: string; model: ReturnType<typeof usePrivateModel>; hidden: boolean }) {
  if (hidden || model.loading || model.resolved) return null
  return <AddKeyNotice text={`${name} uses ${model.modelName}. ${model.notice}`} />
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
