'use client'

import { useEffect, useState } from 'react'
import { agentSettingsRequest } from '@/shared/app/one-shot-request'
import {
  THREAD_PANEL_MIN_WIDTH,
  type ThreadPanelKind,
  getAgentRightSidebarPreferences,
  setAgentRightSidebarPreferences,
} from '@/shared/agents/agent-right-sidebar-preferences'
import {
  canExpand,
  openPage,
  pagesFrom,
  pagesShowing,
  rememberedPage,
  withoutPreviews,
  type ThreadPanelPage,
  type ThreadPanelPages,
} from '../lib/thread-panel-pages'

type ThreadPanelState = { open: boolean; width: number; expanded: boolean; pages: ThreadPanelPages }

function initialThreadPanel(): ThreadPanelState {
  const { open, width, expanded, page } = getAgentRightSidebarPreferences()
  // In a narrow window the panel covers the thread, so a remembered one stays closed until it is asked for.
  const covers = typeof window !== 'undefined' && window.innerWidth < 1024
  return { open: open && !covers, width, expanded, pages: pagesFrom(page) }
}

/** Expanded, the panel takes most of the window but leaves the thread a readable column beside the sidebars. */
function threadPanelWidth({ width, expanded }: ThreadPanelState, page: ThreadPanelPage | null): number {
  if (!expanded || !canExpand(page) || typeof window === 'undefined') return width
  return Math.max(width, Math.round(window.innerWidth - 60 - 272 - 400))
}

/**
 * An agent thread's right panel: open state, pages, width and expansion, remembered across visits, plus its shortcut
 * while a thread is open (⌥F opens Files).
 */
export function useThreadPanel({ agentId, threadId, threadOpen, panels }: {
  agentId: string | null
  /** A synced or private thread. It only tells threads apart here, so it is never sent anywhere. */
  threadId: string | null
  threadOpen: boolean
  /** The thread pages this thread has. Pass the same ones to the panel, so both agree on which page is showing. */
  panels: readonly ThreadPanelKind[]
}) {
  const hasFiles = panels.includes('files')
  const [initial] = useState<ThreadPanelState>(initialThreadPanel)
  const [panel, setPanel] = useState(initial)
  // Opened files belong to one thread, so switching threads closes them.
  const [panelThreadId, setPanelThreadId] = useState(threadId)
  if (panelThreadId !== threadId) {
    setPanelThreadId(threadId)
    setPanel((current) => ({ ...current, pages: withoutPreviews(current.pages) }))
  }

  useEffect(() => {
    if (panel === initial) return
    setAgentRightSidebarPreferences({
      open: panel.open, width: panel.width, expanded: panel.expanded, page: rememberedPage(panel.pages),
    })
  }, [initial, panel])

  useEffect(() => {
    if (!threadOpen || !hasFiles) return
    // An Option shortcut clashes with no browser or text-editing command (the browser owns Cmd+P and Cmd+J).
    const onKey = (event: KeyboardEvent) => {
      // A dialog (agent editor, share, create) owns the keyboard while it is open.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.code !== 'KeyF') return
      setPanel((current) => ({ ...current, open: true, pages: pagesFrom('files') }))
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hasFiles, threadOpen])

  // "Agent settings" in the sidebar's menu, or "Choose a model" in place of the message box.
  useEffect(() => {
    if (!agentId) return
    const take = () => {
      const request = agentSettingsRequest.take(agentId)
      if (request) setPanel((current) => ({ ...current, open: true, pages: request.page ? [{ kind: request.page }] : [] }))
    }
    queueMicrotask(take)
    return agentSettingsRequest.listen(take)
  }, [agentId])

  const pages = pagesShowing(panel.pages, panels)
  const page = pages.at(-1) ?? null
  const show = (next: ThreadPanelPage) => setPanel((current) => ({ ...current, open: true, pages: openPage(current.pages, next) }))
  return {
    open: panel.open,
    pages,
    expanded: panel.expanded,
    width: threadPanelWidth(panel, page),
    /** The page on screen, or null for the agent's settings and a closed panel. */
    shownPage: panel.open ? page : null,
    /** Hides the panel, or opens it on the agent's settings. */
    toggleSettings: () => setPanel((current) => ({ ...current, open: !current.open, pages: current.open ? current.pages : [] })),
    close: () => setPanel((current) => ({ ...current, open: false })),
    updatePages: (update: (pages: ThreadPanelPages) => ThreadPanelPages) => (
      setPanel((current) => ({ ...current, pages: update(pagesShowing(current.pages, panels)) }))
    ),
    openFile: (fileId: string) => show({ kind: 'file', fileId }),
    openLink: (url: string, title?: string) => show({ kind: 'link', url, title }),
    /** Shows the computer widened, for taking control. */
    showComputerExpanded: () => setPanel((current) => ({
      ...current, open: true, expanded: true, pages: openPage(current.pages, { kind: 'computer' }),
    })),
    setExpanded: (expanded: boolean) => setPanel((current) => ({ ...current, expanded })),
    toggleExpanded: () => setPanel((current) => ({ ...current, expanded: !current.expanded })),
    resize: (width: number) => setPanel((current) => ({
      ...current, width: Math.max(THREAD_PANEL_MIN_WIDTH, Math.round(width)), expanded: false,
    })),
  }
}
