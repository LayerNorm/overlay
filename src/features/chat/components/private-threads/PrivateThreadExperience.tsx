'use client'

import { AttachmentPreviewDialog } from '@overlay/chat-react'
import { useChatPanels } from '../chat/useChatPanels'
import { useChatShellPanels } from '../chat/useChatShellPanels'
import { AttachmentViewer } from '../DirectMessageExperience.parts'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useChat } from '@ai-sdk/react'
import { CloudOff } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { AppScreenBody, AppScreenHeader, AppScreenShell, type AppScreenShellProps } from '@overlay/modules-react/shell'
import type { WorkspaceAgentLike } from './private-thread-types'
import { AgentCreature } from '@/components/orb/Creature'
import { FLOATING_BAR_INSET } from '@/components/layout/FloatingBar'
import { AgentThreadHeader, type AgentPanelControl } from '../AgentThreadHeader'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages, useLocalThreadsBridge, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { STREAM_RENDER_THROTTLE_MS } from '@/shared/chat/transcript-limits'
import { usePrivateComposer } from './usePrivateComposer'
import { completedReply } from '@/shared/chat/reply-suggestions'
import { ChatComposer } from '../ChatComposer'
import { useChatAttachments } from '../useChatAttachments'
import { privateComposer, privateTurnSettings, usePrivateFileDrop, usePrivateThreadFeatures } from './private-turn'
import { ChatDropOverlay } from '../ChatDropOverlay'
import { savedFolderChange } from '@/shared/agents/folder-changes'
import { localPathName } from '@/shared/agents/local-paths'
import { PrivateThreadFooter } from './PrivateThreadFooter'
import { NearbyRows } from '../timeline/NearbyRow'
import { ConversationEmptyHero } from '../ConversationEmptyHero'
import { useLocalThreadSync } from './useLocalThreadSync'
import { SyncedThreadCopy } from './SyncedThreadCopy'
import { EarlierForLocalThread, messageWords, movedToComputerText, FolderChangeLine } from './MovedThreadParts'
import { folderName } from '@/components/desktop/this-computer'
import { DesktopChatTransport, TurnNotSentError } from './desktop-chat-transport'
import { createAnswerContinuation, joinedReply, privateApprovalMode, privateThreadWindowRows, privateTranscript, withUnsavedAsk } from './private-thread-view'
import { LoadMessages, PrivateAgentMessage, PrivateRow, PrivateUserMessage, ShowMore, UnansweredMessage } from './PrivateThreadRows'
import { usePrivateTurnActions } from './usePrivateTurnActions'
import { ThreadPartActionsProvider } from '../thread-work/ThreadPartActions'
import { usePrivateThreadFolder } from './usePrivateThreadFolder'
import { PrivateThreadMenu } from './PrivateThreadMenu'
import { usePrivateThreadScroll } from './usePrivateThreadScroll'
import { useShortenedMessages } from './useShortenedMessages'
import { readPrivateThread, usePrivateThreadWindow, type LoadedThread } from './usePrivateThreadWindow'
import { usePrivateModel } from '@/components/desktop/usePrivateModel'
import { localModelNotice } from './LocalModelNotice'
import type { DesktopBridge } from '@overlay/desktop-bridge'

const NOOP = () => {}

/** The agent's panel beside the thread, the same one synced agent threads have. */
export type PrivateThreadPanel = Pick<AppScreenShellProps, 'rightPanel' | 'rightPanelWidth' | 'onRightPanelClose' | 'onRightPanelResize'>

/** A chat or automation on this computer: the same thread without an agent of its own to show. */
export type PrivateThreadSurface = {
  /** "This chat", as its notices say it. */
  subject: string
  /** Instead of the thread's own title, such as an automation's name. */
  title?: string
  /** The name until its first message. */
  emptyTitle: string
  greeting: string
  /** Its model menu. */
  controls: ReactNode
  /** Saves another model for it. Left out when it runs as an agent, which has its own. */
  onModel?(modelId: string): void
  /** Where archiving or deleting it goes. */
  leaveHref: string
  /** In place of the thread's ⋯ menu. */
  headerActions?: ReactNode
  /** What choosing Cloud does, when it isn't moving the thread there. */
  onCloud?(): void
  /** The same, only until something was said in it. */
  onCloudBlank?(): void
}

const SUGGESTED_TEXT = { write: 'Help me write or edit ', lookup: 'Look up ', image: '' } as const

/**
 * A thread that runs and is stored only on this computer (internal/develop/private-threads.md). It uses the same
 * header, transcript blocks and composer as a synced agent thread; the agent loop runs in the desktop app.
 */
export function PrivateThreadExperience({ threadId, workspaceId, agent: savedAgent, permissionDraft, agentPanel, panel, surface }: {
  threadId: string
  workspaceId: string
  agent: WorkspaceAgentLike
  /** The panel's Permissions, which may not be saved yet. */
  permissionDraft: { dirty: boolean; permissionMode: 'ask' | 'auto' }
  agentPanel: AgentPanelControl
  panel?: PrivateThreadPanel
  surface?: PrivateThreadSurface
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
  return <PrivateThreadView key={threadId} bridge={bridge} owner={owner} paged={paged} agent={agent} initial={loaded} agentPanel={agentPanel} panel={panel} surface={surface} />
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

function PrivateThreadHeader({ surface, agentPanel, title, started, working, menu }: {
  surface?: PrivateThreadSurface
  agentPanel: AgentPanelControl
  title: string
  started: boolean
  working: boolean
  menu: ReactNode
}) {
  if (!surface) return <AgentThreadHeader {...agentPanel} title={title} working={working} actions={menu} />
  return <AppScreenHeader title={surface.title ?? (started ? title : surface.emptyTitle)} actions={surface.headerActions ?? menu} />
}

/** Why nothing can be sent. An agent with no model at all says so itself. */
function blockedNotice(model: ReturnType<typeof usePrivateModel>, agent: WorkspaceAgentLike, agentPanel: AgentPanelControl, surface?: PrivateThreadSurface) {
  return agentPanel.blocked
    ?? localModelNotice(model, surface?.subject ?? agent.name, surface?.onModel ? { onModel: surface.onModel } : { agentId: agent.id })
}

/** What choosing Cloud under the message box does, when it isn't moving the thread there. */
const cloudChoice = (surface: PrivateThreadSurface | undefined, started: boolean) => surface?.onCloud ?? (started ? undefined : surface?.onCloudBlank)

function PrivateThreadView({ bridge, owner, paged, agent, initial, agentPanel, panel, surface }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  /** The desktop app reads threads in pages. */
  paged: boolean
  agent: WorkspaceAgentLike
  initial: LoadedThread
  agentPanel: AgentPanelControl
  panel?: PrivateThreadPanel
  surface?: PrivateThreadSurface
}) {
  const router = useRouter()
  const { capabilities } = useOverlayCapabilities()
  const [thread, setThread] = useState(initial.thread)
  const threadId = thread.id
  const { keys } = useLocalModelKeys()
  const { chromeLocal, localMcp, questions, canUndo, canChangeTurns, fullComposer, openFiles } = usePrivateThreadFeatures(paged)
  const [memoryEnabled, setMemoryEnabled] = useState(true)
  const attachments = useChatAttachments()
  const thisComputer = useThisComputer(owner.workspaceId)
  const environmentId = thisComputer.environmentId
  const sync = useLocalThreadSync({ bridge, owner, thread, environmentId, enabled: paged })
  const model = usePrivateModel(bridge, keys, agent.modelId, owner.workspaceId)
  const resolvedModel = model.resolved
  const blocked = blockedNotice(model, agent, agentPanel, surface)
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
  const { pages, hasOlder, hasGap, loading, load, check, refresh, remove, reread, openMessage, highlighted, showLatest } = threadWindow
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
    let reading: Promise<void> = Promise.resolve()
    const offTurn = bridge.on('localThreads.turn', (event) => {
      if (event.threadId !== threadId) return
      if (event.state === 'running') {
        setHostRunning(true)
        // Sent by an automation or from a browser: show its message while the reply is being written.
        if (!transport.reads(event.turnId)) reading = refresh().then(NOOP, NOOP)
        return
      }
      const upToDate = transport.reads(event.turnId) && (!paged || event.state === 'finished')
      // After the read above, so an older one never replaces the finished reply.
      void (upToDate ? Promise.resolve() : reading.then(refresh).then(NOOP, NOOP)).then(() => setHostRunning(false))
    })
    return () => { offThreads(); offTurn() }
  }, [bridge, owner, paged, refresh, threadId, transport])

  const { input, inputRevision, textareaRef, setInput, handleMentionsChange, mentionCategories, controls, actions, restoreUnsent, replyContext, setReplyContext, quote, insertText } = usePrivateComposer({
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
  const actionsFor = usePrivateTurnActions({
    bridge, owner, threadId, enabled: canChangeTurns, running, canSend: Boolean(turnSettings), remove, refresh, router,
    onRemoved: sync.forget, resend: async () => { showLatest(); await chat.sendMessage() },
  })
  const folders = usePrivateThreadFolder({ bridge, owner, threadId, started, sync, setThread, refresh })
  const { previews, activePanel, dialogOpen } = usePrivateThreadPanels(panel)
  const partActions = useMemo(() => ({ onQuote: quote, onOpenAttachmentPreview: previews.openAttachmentPreview }),
    [previews.openAttachmentPreview, quote])
  const composer = privateComposer({ previews, full: fullComposer, attachments, input, memoryEnabled, capabilities })
  const drop = usePrivateFileDrop(fullComposer, attachments)
  const greeting = Boolean(surface?.greeting) && !started
  const menu = (
    <PrivateThreadMenu bridge={bridge} owner={owner} thread={thread} agentName={agent.name} running={running} leaveHref={surface?.leaveHref}
      canMoveToCloud={!surface?.onCloud} canUndo={canUndo} canSearch={paged && started} openMessage={openMessage} />
  )
  const footer = (
    <PrivateThreadFooter
      draft={input}
      bridge={bridge}
      thread={thread}
      started={started}
      canChangeFolder={canChangeTurns}
      busy={running}
      sync={sync}
      onCloud={cloudChoice(surface, started)}
      {...folders}
    />
  )
  return (
    <RoomTranscriptProvider value={transcript}>
    <ThreadPartActionsProvider value={partActions}>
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
        <PrivateThreadHeader surface={surface} agentPanel={agentPanel} title={thread.title} started={started} working={running} menu={menu} />
        <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex min-h-0 flex-1 flex-col">
          <div className={greeting ? 'hidden' : 'relative min-h-0 flex-1'}>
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
              className={`h-full overflow-y-auto overflow-x-hidden px-3 sm:px-4 ${surface ? '' : FLOATING_BAR_INSET}`}>
              <div className={`mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 pb-6 pt-2 ${started ? '' : 'justify-center'}`}>
                <EarlierPart workspaceId={owner.workspaceId} continues={thread.continues} hidden={hasOlder} agent={agent}
                  computerName={thisComputer.name} folder={thread.folder} synced={sync.synced} />
                {started || surface ? null : (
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
                      {message.role === 'user' ? (
                        <PrivateUserMessage message={message} locked={running}
                          onDelete={actionsFor({ ids, latest: false, answers: false }, NOOP).onDeleteTurn} />
                      ) : (
                        <PrivateAgentMessage message={message} agent={agent}
                          streaming={running && index === rows.length - 1}
                          latest={index === rows.length - 1}
                          actions={actionsFor({ ids, latest: index === rows.length - 1, answers: rows[index - 1]?.messages[0]?.role === 'user' },
                            (words) => quote(words ?? messageWords(message), { author: agent.name, messageId: message.id }))}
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
                {!running && messages.at(-1)?.role === 'user'
                  ? <UnansweredMessage failed={status === 'error'} disabled={!turnSettings} onRetry={() => { showLatest(); void chat.sendMessage() }} /> : null}
                <div ref={spacerRef} aria-hidden className="shrink-0" />
              </div>
            </div>
          </div>
          <ChatComposer
            mode="chat"
            surface={{ hideModeMenu: true, hideGenerationModes: true, textOnly: !fullComposer, placeholder: 'What do you want to get done?', mentionCategories, composerControls: surface?.controls }}
            emptyState={{ showCenteredEmptyChat: greeting, greetingLine: surface?.greeting ?? '' }}
            attachments={composer.attachments}
            runtime={{
              followUp: !running && status === 'ready' ? completedReply(messages.at(-1)) : undefined,
              composerNotice: null, isSendBlocked: !turnSettings || Boolean(blocked), isActiveLoading: running, isTemporaryChat: false,
              blockedComposerContent: blocked, afterComposerContent: footer,
            }}
            inputState={{
              replyContext, setReplyContext, textareaRef, input, inputRevision,
              onOpenReplyTarget: ({ messageId }) => { if (messageId) openMessage(messageId) },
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
            actions={{ ...actions, onEmptySuggestion: (id) => insertText(SUGGESTED_TEXT[id]) }}
          />
        </AppScreenBody>
      </div>
    </AppScreenShell>
    </ThreadPartActionsProvider>
    </RoomTranscriptProvider>
  )
}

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

/** A thread moved here from the cloud started there, so its folder is already set. */
function threadStarted(messageCount: number, thread: { continues?: string | null }): boolean {
  return messageCount > 0 || Boolean(thread.continues)
}

/** What the thread continues, a cloud thread that moved here or an imported chat, above its first message here. */
function EarlierPart({ workspaceId, continues, hidden, agent, computerName, folder, synced }: {
  workspaceId: string
  continues: string | null | undefined
  /** Older messages here aren't loaded yet. */
  hidden: boolean
  agent: WorkspaceAgentLike
  computerName: string | null
  folder: string | null
  synced: boolean | null
}) {
  if (!continues || hidden) return null
  return (
    <EarlierForLocalThread workspaceId={workspaceId} continues={continues} agent={agent}
      moved={movedToComputerText({ computerName, folderName: folder ? folderName(folder) : null, synced })} />
  )
}
