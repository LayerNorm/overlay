'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { GitBranch } from 'lucide-react'
import dynamic from 'next/dynamic'
import { preloadWhenIdle } from '@/shared/app/preload-when-idle'
import type { WorkspaceAgentDirectoryItem, WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'
import { LinkPreviewTab, linkTabLabel } from '@overlay/chat-react'
import { Button } from '@overlay/ui/primitives'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import type { useAgentEditorController } from './AgentEditorPage'
import { AgentComputerTabView } from './AgentComputerTab.parts'
import { AgentLibraryTab } from './AgentRightSidebar.parts'
import { AgentSettingsHome, type ThreadComputerStatus } from './AgentSettingsHome'
import { AgentSettingsPage, ComputerSettings, SETTINGS_PAGE_TITLES } from './AgentSettingsPages'
import { SettingsEmpty } from '@/components/layout/SettingsList'
import { ThreadPanel } from './ThreadPanel'
import { ChangesPanel, ProgressPanel } from './ThreadPanel.parts'
import { goBack, openPage, type ThreadPanelPage, type ThreadPanelPages } from '../lib/thread-panel-pages'
import type { useAgentSidebarComputer } from './use-agent-sidebar-computer'
import { createAgentAutosaveScheduler } from '../lib/agent-autosave-scheduler'
import { isAgentEditSaveFailure } from '../lib/agent-edit-save-result'
import type { ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'
import { usesOverlayMark } from '@/shared/agents/chief-identity'
import { checkLinkEmbeddable } from '@/shared/web/link-preview'

// The file and note viewers (rich-text editor, Markdown and code renderers) load when a file is first opened, not
// with the agent page.
const loadLibraryPreview = () => import('./AgentLibraryPreview')
const AgentLibraryPreview = dynamic(
  () => loadLibraryPreview().then((module) => ({ default: module.AgentLibraryPreview })),
  { loading: () => null },
)
// Ready by the time a file is opened, without competing with startup.
preloadWhenIdle(loadLibraryPreview)

export function AgentRightSidebar({
  conversationId,
  panels,
  pages,
  onPagesChange,
  expanded,
  onToggleExpanded,
  onClose,
  pullRequests,
  handoffs,
  editor,
  controlled,
  computerAccess,
  onTakeControl,
  onReleaseControl,
}: {
  /** null in a private thread, whose id must never reach a Convex query. */
  conversationId: string | null
  panels: readonly ThreadPanelKind[]
  pages: ThreadPanelPages
  onPagesChange(update: (pages: ThreadPanelPages) => ThreadPanelPages): void
  expanded: boolean
  onToggleExpanded(): void
  onClose(): void
  pullRequests: readonly WorkspaceThreadPullRequest[]
  /** The work the thread handed off: how much, and its list given what to show when there is none. */
  handoffs: { count: ReactNode; list(emptyState: ReactNode): ReactNode }
  editor: ReturnType<typeof useAgentEditorController>
  controlled: boolean
  computerAccess: ReturnType<typeof useAgentSidebarComputer>
  onTakeControl(ticketUrl: string, computerName: string): void
  onReleaseControl(): void
}) {
  const { capabilities } = useOverlayCapabilities()
  const computersEnabled = capabilities.computers === true
  const [saveFailed, setSaveFailed] = useState(false)
  const schedulerRef = useRef<ReturnType<typeof createAgentAutosaveScheduler> | null>(null)

  const saveRef = useRef(editor.saveEdit)
  const validRef = useRef(editor.valid && editor.form.dirty)
  useLayoutEffect(() => {
    saveRef.current = editor.saveEdit
    validRef.current = editor.valid && editor.form.dirty
  })
  const saveNow = useCallback(async () => {
    setSaveFailed(false)
    const result = await saveRef.current({ silent: true, ignoreBusy: true })
    setSaveFailed(isAgentEditSaveFailure(result))
  }, [])
  useEffect(() => {
    const scheduler = createAgentAutosaveScheduler()
    schedulerRef.current = scheduler
    return () => {
      // Closing the panel must not drop a change still waiting to save, above all one from Auto back to Ask. Flushing
      // also clears the timer, and a save already running is followed by this one.
      scheduler.flush(saveNow, validRef.current)
      if (schedulerRef.current === scheduler) schedulerRef.current = null
    }
  }, [saveNow])
  useEffect(() => {
    schedulerRef.current?.schedule(saveNow, editor.valid && editor.form.dirty)
  }, [editor.form.dirty, editor.form.version, editor.valid, saveNow])
  const flushSave = useCallback(() => {
    schedulerRef.current?.flush(saveNow, validRef.current)
  }, [saveNow])

  const agent = editor.agent as WorkspaceAgentDirectoryItem | null
  const agentName = editor.form.name.trim() || agent?.name || 'Agent'
  const computer = computerAccess.computer
  const computerStatus: ThreadComputerStatus = !computersEnabled ? 'unavailable'
    : computer?.status === 'ready' ? 'running'
      : computerAccess.waking || computer?.status === 'provisioning' ? 'starting'
        : computer || computerAccess.computerLoading ? 'asleep' : 'none'

  const page = pages.at(-1) ?? null
  const open = (next: ThreadPanelPage) => onPagesChange((current) => openPage(current, next))
  const back = () => onPagesChange(goBack)

  // With no computer, the switch below the screen says so to anyone who can add one.
  const showScreen = Boolean(computer || computerAccess.computerLoading || computerAccess.computerError) || !computersEnabled || agent?.canEdit === false

  const renderPage = () => {
    if (!page) {
      return (
        <AgentSettingsHome editor={editor} conversationId={conversationId} panels={panels} computerStatus={computerStatus}
          pullRequests={pullRequests} handoffCount={handoffs.count} onOpen={(kind) => open({ kind })} onBlurSave={flushSave} />
      )
    }
    switch (page.kind) {
      case 'computer': return (
        <>
          {showScreen ? (
            <AgentComputerTabView
              agentName={agentName}
              agentColor={agent?.avatarColor}
              agentShape={agent?.avatarShape}
              isDefault={usesOverlayMark(agent)}
              unavailable={!computersEnabled}
              computer={computer}
              computerLoading={computerAccess.computerLoading}
              computerError={computerAccess.computerError}
              ticketUrl={computerAccess.ticketUrl}
              ticketError={computerAccess.ticketError}
              ticketLoading={computerAccess.ticketLoading}
              controlled={controlled}
              currentUserId={computerAccess.currentUserId}
              controlBusy={computerAccess.controlBusy}
              waking={computerAccess.waking}
              onWake={() => void computerAccess.wake()}
              onRetry={() => void (computerAccess.computerError
                ? computerAccess.loadComputer()
                : computerAccess.retryTicket())}
              onTakeControl={onTakeControl}
              onReleaseControl={onReleaseControl}
            />
          ) : null}
          <ComputerSettings editor={editor} />
        </>
      )
      case 'files': return conversationId
        ? <AgentLibraryTab conversationId={conversationId} onOpenFile={(fileId) => open({ kind: 'file', fileId })} /> : null
      case 'changes': return <ChangesPanel pullRequests={pullRequests} />
      case 'progress': return <ProgressPanel agentName={agentName} />
      case 'assignments': return handoffs.list(
        <SettingsEmpty icon={GitBranch} title="No assignments yet" body={`Work ${agentName} hands to other agents shows up here.`} />,
      )
      case 'file': return <AgentLibraryPreview fileId={page.fileId} onBack={back} onClose={onClose} />
      case 'link': return <LinkPreviewTab key={page.url} url={page.url} title={page.title} onClose={back} checkEmbeddable={checkLinkEmbeddable} />
      default: return <AgentSettingsPage kind={page.kind} editor={editor} onOpen={(kind) => open({ kind })} onBlurSave={flushSave} />
    }
  }

  return (
    <ThreadPanel pages={pages} onPagesChange={onPagesChange} title={pageTitle(page, agentName)}
      expanded={expanded} onToggleExpanded={onToggleExpanded} onClose={onClose}>
      {saveFailed ? (
        <p role="alert" className="flex shrink-0 items-center justify-center gap-1 text-[13px] text-red-600 dark:text-red-400">
          Couldn’t save your changes.
          <Button variant="ghost" size="xs" onClick={flushSave}>Retry</Button>
        </p>
      ) : null}
      {renderPage()}
    </ThreadPanel>
  )
}

const THREAD_PAGE_TITLES: Record<ThreadPanelKind, string> = {
  computer: 'Cloud computer', files: 'Files', changes: 'Changes', progress: 'Progress', assignments: 'Assignments',
}

function pageTitle(page: ThreadPanelPage | null, agentName: string): string {
  if (!page) return agentName
  if (page.kind === 'file') return 'File'
  if (page.kind === 'link') return linkTabLabel(page.url, page.title)
  return { ...SETTINGS_PAGE_TITLES, ...THREAD_PAGE_TITLES }[page.kind]
}
