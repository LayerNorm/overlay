'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { useNewThreadShortcut } from '@/hooks/use-agent-shortcuts'
import { toast } from '@overlay/ui/primitives'
import { Bot } from 'lucide-react'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { threadSwitchView } from '@/components/desktop/ThreadSwitchBoundary'
import { useAppSettings } from '@/components/providers/AppSettingsProvider'
import { LinkOpenInterceptor } from '@/components/LinkOpenInterceptor'
import { DirectMessageExperience } from '@/features/chat/components/DirectMessageExperience'
import { ChatSurfaceEmptyState } from '@/features/chat/components/ChatSurfaceEmptyState'
import { ConversationRouteSkeleton } from '@/features/chat/components/ChatSkeletons'
import { ThreadHandoffs } from '@/features/chat/components/ThreadHandoffs'
import { NewAgentDialog, replaceThreadAddress } from './AgentConversationWorkspace.lazy'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { RightSidebarToggle } from '@overlay/modules-react/shell'
import { ChatFilesProvider, useChatFilesHost, type ChatFilesHost } from '@overlay/chat-react'
import {
  agentsForMode,
  clearAgentOpened,
  pickAgentToOpen,
  rememberAgentOpened,
} from '@/shared/agents/last-agent-by-workspace'
import {
  getAgentEditorPanelMode,
  setAgentEditorPanelMode,
} from '@/shared/agents/agent-editor-presentation'
import { openLauncher } from '../lib/thread-panel-tabs'
import { nextLauncherId, PRIVATE_THREAD_PANELS, THREAD_PANELS } from './ThreadPanel'
import { useThreadPanel } from './use-thread-panel'
import { NEW_AGENT_EVENT } from '@/shared/workspace/sidebar-events'
import { AgentRightSidebar } from './AgentRightSidebar'
import { sendAgentGreeting, startAgentChat } from '../lib/agent-chat'
import { useAgentConversationComputer } from './use-agent-conversation-computer'
import { useAgentThreadScope } from '../lib/use-agent-thread-scope'
import { usePanelScope } from '@/hooks/use-panel-scope'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { requestedAgentScope, AgentDirectoryScreen, AgentEditorPanel, AgentSettingsButton } from './AgentConversationWorkspace.parts'
import { useAgentDirectory, useEnsurePersonalChief } from '@/hooks/use-agent-directory'
import { isPrivateThreadId } from '@/shared/agents/private-threads'
import type { PrivateThreadPanel } from '@/features/chat/components/private-threads/PrivateThreadExperience'
import { useMutation } from 'convex/react'
import { api } from '../../../../convex/_generated/api'
import { openAgentComputerControl } from '../lib/agent-computer-control'
import { captureNavigationIntent } from '@/shared/app/navigation-intent'
import { useOnboardingHandoffReady } from '@/components/providers/OnboardingHandoff'

// Private threads run only in the desktop app; their code loads on first use.
const PrivateThreadExperience = dynamic(
  () => import('@/features/chat/components/private-threads/PrivateThreadExperience')
    .then((module) => ({ default: module.PrivateThreadExperience })),
  { loading: () => <ConversationRouteSkeleton /> },
)


type EditorMode = 'new' | 'edit' | null

/** Post-create/archive/retry navigation. Own budget, kept out of the component. */
function useAgentWorkspaceActions(args: {
  activeWorkspaceId: string | null
  buildHref: ReturnType<typeof useWorkspaceHref>
  agentId: string | null
  scope: PanelScope
  router: { push(href: string): void; replace(href: string): void }
  onEditorModeChange(mode: EditorMode): void
  onError(message: string | null): void
  onRetry(): void
}) {
  const { activeWorkspaceId, buildHref, agentId, scope, router, onEditorModeChange, onError, onRetry } = args
  const resolveMainThread = useMutation(api.agents.threads.resolveMain)

  const openCreatedAgent = useCallback(
    (agent: WorkspaceAgentDirectoryItem) => {
      onEditorModeChange(null)
      onError(null)
      void (async () => {
        try {
          const conversationId = await startAgentChat({
            workspaceId: activeWorkspaceId,
            agentId: agent.id,
            agentPrincipalId: agent.principalId,
            initialMessage: agent.instructions,
            surface: 'agents',
            // A new agent belongs to the mode its visibility puts it in.
            scope: agent.visibility === 'workspace' ? 'workspace' : 'personal',
            buildHref,
            resolveAgentThread: resolveMainThread,
            push: (href) => router.push(href),
          })
          if (conversationId && activeWorkspaceId && !agent.instructions.trim()) {
            await sendAgentGreeting({ workspaceId: activeWorkspaceId, conversationId, agentId: agent.id })
          }
        } catch (chatError) {
          onError(chatError instanceof Error ? chatError.message : 'Could not open the new agent.')
        }
      })()
    },
    [activeWorkspaceId, buildHref, resolveMainThread, router, onEditorModeChange, onError],
  )

  const handleArchived = useCallback(() => {
    onEditorModeChange(null)
    if (agentId) clearAgentOpened(activeWorkspaceId, agentId)
    router.replace(buildHref(activeWorkspaceId, '/app/agents', scope))
  }, [activeWorkspaceId, buildHref, agentId, scope, router, onEditorModeChange])

  const retryOpen = useCallback(() => {
    onError(null)
    onRetry()
  }, [onError, onRetry])

  return { openCreatedAgent, handleArchived, retryOpen }
}

function useWorkspaceAgentDirectory(
  activeWorkspaceId: string | null,
): { directory: WorkspaceAgentDirectoryItem[] | null; viewerPrincipalId: string | null; loadError: string | null; refreshing: boolean } {
  const live = useAgentDirectory()
  if (live.workspaceId !== activeWorkspaceId || live.status === 'loading') {
    return { directory: null, viewerPrincipalId: null, loadError: null, refreshing: true }
  }
  return {
    directory: live.agents,
    viewerPrincipalId: live.viewerPrincipalId,
    loadError: live.status === 'unavailable' ? 'Could not load your agents. Check your connection and retry.' : null,
    refreshing: false,
  }
}

/** Opens the picked agent's conversation. Own budget, kept out of the component. */
function useAgentAutoOpen(args: {
  conversationId: string | null
  activeWorkspaceId: string | null
  agentId: string | null
  directory: WorkspaceAgentDirectoryItem[] | null
  viewerPrincipalId: string | null
  scope: PanelScope
  buildHref: ReturnType<typeof useWorkspaceHref>
  retryCount: number
  router: { replace(href: string): void }
  onResolvingChange(next: boolean): void
  onError(message: string | null): void
}) {
  const {
    conversationId, activeWorkspaceId, agentId, directory, viewerPrincipalId, scope, buildHref, retryCount, router,
    onResolvingChange, onError,
  } = args
  const attemptedAgentRef = useRef<string | null>(null)
  const resolveLatestActivity = useMutation(api.agents.threads.resolveLatestActivity)

  useEffect(() => {
    attemptedAgentRef.current = null
  }, [activeWorkspaceId, conversationId, scope, retryCount])

  useEffect(() => {
    if (conversationId || !activeWorkspaceId || !directory || directory.length === 0) return
    const scopedDirectory = agentsForMode(directory, viewerPrincipalId, scope)
    if (agentId && !scopedDirectory.some((agent) => agent.id === agentId)) return
    const target = pickAgentToOpen(scopedDirectory, activeWorkspaceId, agentId)
    if (!target || attemptedAgentRef.current === target.id) return
    attemptedAgentRef.current = target.id
    rememberAgentOpened(activeWorkspaceId, target.id)
    onResolvingChange(true)
    onError(null)
    let cancelled = false
    const intentIsCurrent = captureNavigationIntent(`${window.location.pathname}${window.location.search}${window.location.hash}`)
    void (async () => {
      try {
        await startAgentChat({
          workspaceId: activeWorkspaceId,
          agentId: target.id,
          agentPrincipalId: target.principalId,
          surface: 'agents',
          scope,
          buildHref,
          resolveAgentThread: resolveLatestActivity,
          push: (href) => { if (!cancelled && intentIsCurrent()) replaceThreadAddress(router, href) },
        })
      } catch (chatError) {
        if (!cancelled && intentIsCurrent()) onError(chatError instanceof Error ? chatError.message : 'Could not open the agent conversation.')
      } finally {
        if (!cancelled) onResolvingChange(false)
      }
    })()
    return () => { cancelled = true; attemptedAgentRef.current = null; onResolvingChange(false) }
  }, [conversationId, activeWorkspaceId, agentId, directory, viewerPrincipalId, scope, buildHref, retryCount, resolveLatestActivity, router, onResolvingChange, onError])
}

function useRequestedAgentScopeRedirect(args: {
  agentId: string | null
  requestedAgent: WorkspaceAgentDirectoryItem | null
  scope: PanelScope
  requestedScope: PanelScope | null
  pathname: string
  search: string
  buildHref: ReturnType<typeof useWorkspaceHref>
  router: ReturnType<typeof useRouter>
}) {
  const { agentId, requestedAgent, scope, requestedScope, pathname, search, buildHref, router } = args
  useEffect(() => {
    if (!agentId || !requestedAgent || !requestedScope || requestedAgent.archivedAt || requestedScope === scope) return
    const current = `${pathname}${search ? `?${search}` : ''}${window.location.hash}`
    router.replace(buildHref(null, current, requestedScope))
  }, [agentId, buildHref, pathname, requestedAgent, requestedScope, router, scope, search])
}

/** A private thread lives only in the desktop app; its id never reaches a Convex query. */
function threadIdsFrom(requestedThreadId: string | null) {
  const privateThreadId = isPrivateThreadId(requestedThreadId) ? requestedThreadId : null
  const conversationId = privateThreadId ? null : requestedThreadId
  return { requestedThreadId, privateThreadId, conversationId, panels: conversationId ? THREAD_PANELS : PRIVATE_THREAD_PANELS }
}

/** The private thread on screen, once its agent is known; null for any other thread. */
function privateThreadView(args: {
  privateThreadId: string | null
  ready: boolean
  agent: WorkspaceAgentDirectoryItem | null
  workspaceId: string | null
  permissionDraft: { dirty: boolean; permissionMode: 'ask' | 'auto' }
  headerActions: ReactNode
  panel: PrivateThreadPanel
}) {
  if (!args.privateThreadId || !args.ready || !args.agent || !args.workspaceId) return null
  return (
    <PrivateThreadExperience
      key={args.privateThreadId}
      threadId={args.privateThreadId}
      workspaceId={args.workspaceId}
      agent={args.agent}
      permissionDraft={args.permissionDraft}
      headerActions={args.headerActions}
      panel={args.panel}
    />
  )
}

function agentDetailRouteState(args: {
  conversationId: string | null
  agentId: string | null
  activeWorkspaceId: string | null
  loadError: string | null
  directory: WorkspaceAgentDirectoryItem[] | null
  requestedAgent: WorkspaceAgentDirectoryItem | null
  directoryRefreshing: boolean
  viewerPrincipalId: string | null
  requestedScope: PanelScope | null
  scope: PanelScope
}): 'none' | 'unavailable' | 'pending' | 'ready' {
  if (!args.conversationId || !args.agentId) return 'none'
  if (!args.activeWorkspaceId || args.loadError) return 'unavailable'
  if (!args.directory || (!args.requestedAgent && args.directoryRefreshing)) return 'pending'
  if (!args.requestedAgent || !args.viewerPrincipalId || args.requestedAgent.archivedAt) return 'unavailable'
  if (args.requestedScope !== args.scope) return 'pending'
  return 'ready'
}

export function AgentConversationWorkspace() {
  return <ScopedAgentConversationWorkspace />
}

function ScopedAgentConversationWorkspace() {
  const { activeWorkspaceId } = useWorkspace()
  const searchParams = useSearchParams()
  const agentId = searchParams?.get('agent') ?? searchParams?.get('agentId') ?? null
  const scopeKey = JSON.stringify([activeWorkspaceId, agentId])
  return <AgentConversationWorkspaceContent key={scopeKey} />
}

function AgentConversationWorkspaceContent() {
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const buildWorkspaceHref = useWorkspaceHref()
  const searchParams = useSearchParams()
  const { activeWorkspaceId } = useWorkspace()
  const agentId = searchParams?.get('agent') ?? searchParams?.get('agentId') ?? null
  const { requestedThreadId, privateThreadId, conversationId, panels } = threadIdsFrom(searchParams?.get('id') ?? null)
  const { settings } = useAppSettings()
  const panel = useThreadPanel({ threadId: requestedThreadId, threadOpen: Boolean(agentId && requestedThreadId), panels })
  const [editorMode, setEditorMode] = useState<EditorMode>(null)
  const [panelMode, setPanelModeState] = useState<'dialog' | 'side'>(() => getAgentEditorPanelMode())
  const setPanelMode = useCallback((next: 'dialog' | 'side') => {
    setAgentEditorPanelMode(next)
    setPanelModeState(next)
  }, [])
  const [error, setError] = useState<string | null>(null)
  const [resolving, setResolving] = useState(false)
  const [retryCount, setRetryCount] = useState(0)
  const closeRightSidebar = () => panel.setOpen(false)
  const { shownTab } = panel
  const outerFilesHost = useChatFilesHost()
  // Files opened from this thread's chat cards and tool rows open as tabs in its panel, so the user stays here.
  const filesHost: ChatFilesHost = {
    useFileSummaries: outerFilesHost.useFileSummaries,
    openFile: ({ id }) => panel.openFile(id),
    activeFileId: shownTab?.kind === 'file' ? shownTab.fileId : null,
  }
  const { sidebarEditor, computerAccess, computerControl, updateComputerControl } = useAgentConversationComputer({
    activeWorkspaceId,
    agentId,
    threadId: requestedThreadId,
    computerVisible: shownTab?.kind === 'computer',
    onClose: closeRightSidebar,
    onArchived: () => {
      setEditorMode(null)
      if (agentId) clearAgentOpened(activeWorkspaceId, agentId)
      router.replace(buildWorkspaceHref(activeWorkspaceId, '/app/agents', 'personal'))
    },
  })
  // Taking control widens the panel over the thread; releasing returns it to the width it had.
  const widenedForControl = useRef(false)
  const releaseComputerControl = () => {
    void computerAccess.changeControl('release').then((confirmed) => {
      if (!confirmed) return
      if (panel.open) computerAccess.retryTicket()
      updateComputerControl(null)
      if (widenedForControl.current) panel.setExpanded(false)
      widenedForControl.current = false
    })
  }

  const createRequested = searchParams?.get('createAgent') === '1'
  const [createOpen, setCreateOpen] = useState(createRequested)

  // "New agent" opens the creation dialog; nothing is created until the
  // person confirms.
  const openCreate = useCallback(() => {
    setError(null)
    setEditorMode(null)
    setCreateOpen(true)
  }, [])

  useEffect(() => {
    const onNewAgent = (event: Event) => {
      event.preventDefault()
      openCreate()
    }
    window.addEventListener(NEW_AGENT_EVENT, onNewAgent)
    return () => window.removeEventListener(NEW_AGENT_EVENT, onNewAgent)
  }, [openCreate])

  useEffect(() => {
    if (!createRequested) return
    const url = new URL(window.location.href)
    url.searchParams.delete('createAgent')
    replaceThreadAddress(router, url.href)
  }, [createRequested, router])

  const closeEditor = useCallback(() => setEditorMode(null), [])
  const scope = usePanelScope()
  useEnsurePersonalChief(scope === 'personal')

  const workspaceActions = useAgentWorkspaceActions({
    activeWorkspaceId,
    buildHref: buildWorkspaceHref,
    agentId,
    scope,
    router,
    onEditorModeChange: setEditorMode,
    onError: setError,
    onRetry: () => setRetryCount((count) => count + 1),
  })
  const { openCreatedAgent, handleArchived, retryOpen } = workspaceActions

  // Owns the no-conversation state: load the roster, then open the picked
  // agent directly. The blank page only ever appears when the workspace
  // genuinely has no agents. The sidebar no longer auto-opens, so exactly
  // one DM creation runs per landing.
  const { directory, viewerPrincipalId, loadError, refreshing: directoryRefreshing } = useWorkspaceAgentDirectory(activeWorkspaceId)
  const threadScope = useAgentThreadScope({
    workspaceId: activeWorkspaceId, agentId, conversationId, directory,
  })
  const requestedAgent = directory?.find((agent) => agent.id === agentId) ?? null
  const requestedScope = requestedAgentScope(requestedAgent, viewerPrincipalId)
  const createThread = useMutation(api.agents.threads.create)
  useNewThreadShortcut({
    agentId: requestedAgent?.id ?? null,
    scope,
    create: async () => {
      if (!activeWorkspaceId || !requestedAgent) throw new Error('Missing active agent')
      return createThread({ workspaceId: activeWorkspaceId, agentId: requestedAgent.id })
    },
    onError: () => toast.error('Could not start a thread. Check your connection and try again.'),
  })

  useAgentAutoOpen({
    conversationId: requestedThreadId,
    activeWorkspaceId: createOpen || createRequested ? null : activeWorkspaceId,
    agentId,
    directory,
    viewerPrincipalId,
    scope,
    buildHref: buildWorkspaceHref,
    retryCount,
    router,
    onResolvingChange: setResolving,
    onError: setError,
  })

  useRequestedAgentScopeRedirect({
    agentId,
    requestedAgent,
    scope,
    requestedScope,
    pathname,
    search: searchParams?.toString() ?? '',
    buildHref: buildWorkspaceHref,
    router,
  })

  const editor = editorMode ? (
    <AgentEditorPanel
      key={`${editorMode}:${agentId ?? 'new'}`}
      mode={editorMode}
      agentId={agentId}
      panelMode={panelMode}
      onTogglePanelMode={() => setPanelMode(panelMode === 'dialog' ? 'side' : 'dialog')}
      onClose={closeEditor}
      onCreated={openCreatedAgent}
      onArchived={handleArchived}
    />
  ) : null
  // Side mode docks through the screen's rightPanel slot; rendering the panel
  // as a plain sibling stacks it under the content instead of beside it.
  const sideEditor = panelMode === 'side' ? editor : null
  const dialogEditor = panelMode === 'dialog' ? editor : null
  const createDialog = (
    <NewAgentDialog
      open={createOpen}
      workspaceId={activeWorkspaceId}
      mode={scope}
      onClose={() => setCreateOpen(false)}
      onReopen={() => setCreateOpen(true)}
      onCreated={openCreatedAgent}
    />
  )

  const settingsButton = (
    <AgentSettingsButton
      hasAgent={false}
      active={Boolean(editorMode)}
      onClick={openCreate}
    />
  )

  const detailState = agentDetailRouteState({
    conversationId: requestedThreadId,
    agentId,
    activeWorkspaceId,
    loadError,
    directory,
    requestedAgent,
    directoryRefreshing,
    viewerPrincipalId,
    requestedScope,
    scope,
  })
  useOnboardingHandoffReady(requestedThreadId, detailState === 'unavailable' || (detailState === 'ready' && !threadScope.pending))
  if (detailState === 'unavailable') {
    return (
      <ChatSurfaceEmptyState
        icon={Bot}
        title="Agent unavailable"
        description="This agent could not be opened."
      />
    )
  }
  if (detailState === 'pending') return <ConversationRouteSkeleton />
  if (threadScope.pending) return threadSwitchView(requestedThreadId, <ConversationRouteSkeleton />, false)

  const agentSidebar = agentId && panel.open ? (
    <AgentRightSidebar
      conversationId={conversationId}
      panels={panels}
      tabs={panel.tabs}
      onTabsChange={panel.updateTabs}
      onOpenLauncher={() => panel.updateTabs((tabs) => openLauncher(tabs, nextLauncherId()))}
      expanded={panel.expanded}
      onToggleExpanded={panel.toggleExpanded}
      onClose={closeRightSidebar}
      pullRequests={threadScope.pullRequests}
      handoffs={(emptyState) => <ThreadHandoffs emptyState={emptyState} />}
      editor={sidebarEditor}
      controlled={Boolean(computerControl)}
      computerAccess={computerAccess}
      onReleaseControl={releaseComputerControl}
      onTakeControl={(ticketUrl, computerName) => {
        void openAgentComputerControl({
          computer: computerAccess.computer,
          currentUserId: computerAccess.currentUserId,
          ticketUrl,
          computerName,
          changeControl: computerAccess.changeControl,
          onOpen: (control) => {
            updateComputerControl(control)
            if (!panel.expanded) widenedForControl.current = true
            panel.showComputerExpanded()
          },
        })
      }}
    />
  ) : null
  const sidebarToggle = agentId ? (
    <RightSidebarToggle
      open={panel.open}
      onToggle={() => panel.setOpen(!panel.open)}
    />
  ) : undefined

  const privateThread = privateThreadView({
    privateThreadId, ready: detailState === 'ready', agent: requestedAgent, workspaceId: activeWorkspaceId,
    permissionDraft: sidebarEditor.form,
    headerActions: sidebarToggle,
    panel: {
      rightPanel: agentSidebar,
      rightPanelWidth: panel.width,
      onRightPanelResize: panel.resize,
      onRightPanelClose: closeRightSidebar,
    },
  })
  if (privateThread) return threadSwitchView(requestedThreadId,
    <>
      <ChatFilesProvider value={filesHost}>
        <LinkOpenInterceptor preference={settings.linkOpenPreference} onOpenInOverlay={panel.openLink} onOpenFile={panel.openFile} />
        {privateThread}
      </ChatFilesProvider>
      {createDialog}
    </>
  )

  if (conversationId && threadScope.allowed) {
    return threadSwitchView(requestedThreadId,
      <>
        <ChatFilesProvider value={filesHost}>
        <DirectMessageExperience
          key={conversationId}
          conversationId={conversationId}
          headerActions={sidebarToggle}
          externalRightPanel={agentSidebar}
          externalRightPanelLabel="Thread panel"
          externalRightPanelMode="docked"
          externalRightPanelWidth={panel.width}
          onExternalRightPanelResize={panel.resize}
          onExternalRightPanelClose={closeRightSidebar}
          onOpenLink={panel.openLink}
          onOpenFile={panel.openFile}
        />
        </ChatFilesProvider>
        {dialogEditor}
        {createDialog}
      </>
    )
  }

  return threadSwitchView(requestedThreadId,
    <>
      <AgentDirectoryScreen
        loadingView={<ConversationRouteSkeleton label="Opening your agent" />}
        settingsButton={settingsButton}
        sideEditor={sideEditor}
        onRightPanelClose={closeEditor}
        activeWorkspaceId={activeWorkspaceId}
        directory={directory}
        viewerPrincipalId={viewerPrincipalId}
        scope={scope}
        resolving={resolving}
        error={error ?? threadScope.error}
        loadError={loadError}
        onRetry={retryOpen}
        onCreate={openCreate}
      />
      {dialogEditor}
      {createDialog}
    </>, false
  )
}
