'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, Maximize2, Minimize2, X } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { FLOATING_BUTTON, FloatingBar } from '@/components/layout/FloatingBar'
import type { ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'
import { canExpand, goBack, pageKey, type ThreadPanelPages } from '../lib/thread-panel-pages'

/** The thread's own pages, in the order the settings list them. */
export const THREAD_PANELS: readonly ThreadPanelKind[] = ['computer', 'files', 'changes', 'progress', 'assignments']

/** A private thread has no cloud conversation, which is where files and assignments are kept. */
export const PRIVATE_THREAD_PANELS: readonly ThreadPanelKind[] = ['computer', 'changes', 'progress']

/** How far the settings scroll before the agent's name moves into the bar. */
const NAME_LEAVES_AT = 130

/** Which way the page showing came in, so it slides from that side. The first page doesn't slide. */
function usePageMotion(key: string, depth: number) {
  const [page, setPage] = useState<{ key: string; depth: number; motion?: 'in' | 'back' }>({ key, depth })
  if (page.key !== key) setPage({ key, depth, motion: depth < page.depth ? 'back' : 'in' })
  return page.motion
}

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
  const key = pageKey(page)
  const motion = usePageMotion(key, pages.length)
  const [scroll, setScroll] = useState({ key, top: 0 })
  const scrollTop = scroll.key === key ? scroll.top : 0
  const panelRef = useRef<HTMLElement>(null)
  // The row that opened a page is gone once it shows, so keyboard focus moves to the panel instead of the document.
  useEffect(() => {
    if (motion && document.activeElement === document.body) panelRef.current?.focus({ preventScroll: true })
  }, [key, motion])

  // Files and notes bring their own bar, with their own actions.
  const ownBar = page?.kind === 'file'
  // A web page fills the panel, so its bar sits above it instead of over it.
  const fills = ownBar || page?.kind === 'link'
  const bar = ownBar ? null : (
    <FloatingBar
      flow={fills}
      veil={scrollTop > 6}
      left={page ? (
        <Button variant="ghost" type="button" aria-label="Back" title="Back" className={FLOATING_BUTTON}
          onClick={() => onPagesChange(goBack)}>
          <ChevronLeft size={18} />
        </Button>
      ) : null}
      right={(
        <>
          {canExpand(page) ? (
            <Button variant="ghost" type="button" aria-label={expanded ? 'Restore panel' : 'Expand panel'}
              title={expanded ? 'Restore panel' : 'Expand panel'} onClick={onToggleExpanded} className={`${FLOATING_BUTTON} hidden lg:inline-flex`}>
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </Button>
          ) : null}
          <Button variant="ghost" type="button" aria-label="Close panel" title="Close panel" className={FLOATING_BUTTON} onClick={onClose}>
            <X size={17} />
          </Button>
        </>
      )}
    >
      {page || scrollTop > NAME_LEAVES_AT ? <h2 className="truncate text-[15px] font-medium text-(--foreground)">{title}</h2> : null}
    </FloatingBar>
  )
  return (
    <aside ref={panelRef} tabIndex={-1} data-slot="right-sidebar" aria-label="Thread panel"
      className="settings-panel relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-(--settings-page) outline-none">
      {fills ? bar : null}
      <div key={key} data-motion={motion}
        onScroll={fills ? undefined : (event) => {
          if (event.target === event.currentTarget) setScroll({ key, top: event.currentTarget.scrollTop })
        }}
        className={`settings-page flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden ${
          fills ? 'overflow-hidden' : `gap-[22px] overflow-y-auto px-4 pb-8 ${page ? 'pt-[68px]' : 'pt-9'}`
        }`}>
        {children}
      </div>
      {fills ? null : bar}
    </aside>
  )
}
