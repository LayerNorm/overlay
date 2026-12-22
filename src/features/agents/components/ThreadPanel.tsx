'use client'

import type { ReactNode } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { GroupedPanel } from '@/components/layout/GroupedPanel'
import type { ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'
import { canExpand, goBack, pageKey, type ThreadPanelPages } from '../lib/thread-panel-pages'

/** The thread's own pages, in the order the settings list them. */
export const THREAD_PANELS: readonly ThreadPanelKind[] = ['computer', 'files', 'changes', 'progress', 'assignments']

/** A private thread has no cloud conversation, which is where files and assignments are kept. */
export const PRIVATE_THREAD_PANELS: readonly ThreadPanelKind[] = ['computer', 'changes', 'progress']

/** How far the settings scroll before the agent's name moves into the bar. */
const NAME_LEAVES_AT = 130

/**
 * The panel beside an agent thread: the agent's settings, with each setting and each part of the thread on a page of
 * its own. Back returns to the page before, Close hides the panel.
 */
export function ThreadPanel({ pages, onPagesChange, title, expanded, onToggleExpanded, onClose, children }: {
  /** The pages this thread can show (`pagesShowing`). */
  pages: ThreadPanelPages
  onPagesChange(update: (pages: ThreadPanelPages) => ThreadPanelPages): void
  /** The page showing, or the agent's name on its settings. */
  title: string
  expanded: boolean
  onToggleExpanded(): void
  onClose(): void
  children: ReactNode
}) {
  const page = pages.at(-1) ?? null
  return (
    <GroupedPanel
      label="Thread panel"
      data-slot="right-sidebar"
      pageKey={pageKey(page)}
      depth={pages.length}
      title={title}
      titleAt={NAME_LEAVES_AT}
      className="pt-9"
      // Files and notes bring their own bar, with their own actions. A web page fills the panel, so its bar sits above it.
      bar={page?.kind === 'file' ? 'none' : page?.kind === 'link' ? 'flow' : 'float'}
      onBack={() => onPagesChange(goBack)}
      onClose={onClose}
      actions={canExpand(page) ? (
        <Button variant="ghost" type="button" aria-label={expanded ? 'Restore panel' : 'Expand panel'}
          title={expanded ? 'Restore panel' : 'Expand panel'} onClick={onToggleExpanded} className={`${FLOATING_BUTTON} hidden lg:inline-flex`}>
          {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </Button>
      ) : null}
    >
      {children}
    </GroupedPanel>
  )
}
