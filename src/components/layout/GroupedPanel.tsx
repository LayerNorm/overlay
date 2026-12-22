'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, X } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { FLOATING_BUTTON, FloatingBar } from './FloatingBar'

/** Which way the page showing came in, so it slides from that side. The first page doesn't slide. */
function usePageMotion(key: string, depth: number) {
  const [page, setPage] = useState<{ key: string; depth: number; motion?: 'in' | 'back' }>({ key, depth })
  if (page.key !== key) setPage({ key, depth, motion: depth < page.depth ? 'back' : 'in' })
  return page.motion
}

/**
 * A right panel of grouped rows (SettingsList) under a floating bar. A row can open a page of its own, which slides in;
 * Back returns to the page before and Close hides the panel.
 */
export function GroupedPanel({ label, pageKey, depth, title, onBack, actions, onClose, closeLabel = 'Close panel', bar = 'float', titleAt = 0, className = '', children, ...slot }: {
  label: string
  /** The page showing, and how many pages are above it. */
  pageKey: string
  depth: number
  title: string
  onBack(): void
  /** Beside Close. */
  actions?: ReactNode
  onClose(): void
  closeLabel?: string
  /** `flow` sits above a page that fills the panel; `none` is for a page with a bar of its own. */
  bar?: 'float' | 'flow' | 'none'
  /** How far the first page scrolls before its title moves into the bar. */
  titleAt?: number
  /** The first page's own top padding. */
  className?: string
  children: ReactNode
  'data-slot'?: string
  'data-testid'?: string
}) {
  const motion = usePageMotion(pageKey, depth)
  const [scroll, setScroll] = useState({ key: pageKey, top: 0 })
  const scrollTop = scroll.key === pageKey ? scroll.top : 0
  const panelRef = useRef<HTMLElement>(null)
  // The row that opened a page is gone once it shows, so keyboard focus moves to the panel instead of the document.
  useEffect(() => {
    if (motion && document.activeElement === document.body) panelRef.current?.focus({ preventScroll: true })
  }, [pageKey, motion])

  const fills = bar !== 'float'
  const header = bar === 'none' ? null : (
    <FloatingBar
      flow={fills}
      veil={scrollTop > 6}
      left={depth > 0 ? (
        <Button variant="ghost" type="button" aria-label="Back" title="Back" className={FLOATING_BUTTON} onClick={onBack}>
          <ChevronLeft size={18} />
        </Button>
      ) : null}
      right={(
        <>
          {actions}
          <Button variant="ghost" type="button" aria-label={closeLabel} title={closeLabel} className={FLOATING_BUTTON} onClick={onClose}>
            <X size={17} />
          </Button>
        </>
      )}
    >
      {depth > 0 || scrollTop > titleAt ? <h2 className="truncate text-[15px] font-medium text-(--foreground)">{title}</h2> : null}
    </FloatingBar>
  )
  return (
    <aside ref={panelRef} tabIndex={-1} aria-label={label} {...slot}
      className="settings-panel relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-(--settings-page) outline-none">
      {fills ? header : null}
      <div key={pageKey} data-motion={motion}
        onScroll={fills ? undefined : (event) => {
          if (event.target === event.currentTarget) setScroll({ key: pageKey, top: event.currentTarget.scrollTop })
        }}
        className={`settings-page flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden ${
          fills ? 'overflow-hidden' : `gap-[22px] overflow-y-auto px-4 pb-8 ${depth > 0 ? 'pt-[68px]' : className}`
        }`}>
        {children}
      </div>
      {fills ? null : header}
    </aside>
  )
}

/**
 * For a panel that opens with its title: the first line sits level with the floating buttons, and every line keeps
 * clear of Close.
 */
export const PANEL_TITLE_PAGE = 'pt-[17px]'
export const PANEL_TITLE = 'pl-1 pr-12 text-xl leading-[26px] font-semibold tracking-[-0.01em] text-(--foreground)'
/** By here the title's first line has scrolled under the bar, which shows it instead. */
export const PANEL_TITLE_LEAVES_AT = 24

/** What a panel is about: a picture over a name and a quiet line. */
export function PanelHero({ avatar, title, subtitle }: { avatar: ReactNode; title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-3 text-center">
      {avatar}
      <div className="mt-3 max-w-full text-[22px] leading-7 font-semibold tracking-[-0.01em] text-(--foreground)">{title}</div>
      {subtitle ? <p className="mt-0.5 text-sm text-(--muted)">{subtitle}</p> : null}
    </div>
  )
}
