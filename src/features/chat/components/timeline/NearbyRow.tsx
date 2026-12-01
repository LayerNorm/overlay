'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'

/** Rows render this many screens beyond what is visible, so they are ready before the reader reaches them. */
const RENDER_AHEAD_SCREENS = 2

/** Enough of a message for a screen reader to recognise it. Reaching it renders the whole message. */
export const ROW_LABEL_CHARS = 200

type RowObserver = {
  observe: (row: HTMLElement, onChange: (near: boolean, height: number) => void) => () => void
  /** The height to give a row that hasn't rendered yet, or null to render it straight away. */
  startHeight: () => number | null
}
const RowObserverContext = createContext<RowObserver | null>(null)

/** Watches a scroller's rows with one observer. Without it, every row stays rendered. */
export function NearbyRows({ scrollerRef, children }: { scrollerRef: RefObject<HTMLElement | null>; children: ReactNode }) {
  const observerRef = useRef<IntersectionObserver | null>(null)
  const rowsRef = useRef(new Map<Element, (near: boolean, height: number) => void>())
  const observe = useCallback<RowObserver['observe']>((row, onChange) => {
    rowsRef.current.set(row, onChange)
    if (!observerRef.current && scrollerRef.current && typeof IntersectionObserver !== 'undefined') {
      observerRef.current = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const { height } = entry.boundingClientRect
          if (height > 0 && (entry.target as HTMLElement).dataset.nearbyRow === '') {
            heightsRef.current.total += height
            heightsRef.current.rows += 1
          }
          rowsRef.current.get(entry.target)?.(entry.isIntersecting, height)
        }
      }, { root: scrollerRef.current, rootMargin: `${RENDER_AHEAD_SCREENS * 100}% 0px` })
      for (const known of rowsRef.current.keys()) observerRef.current.observe(known)
    } else {
      observerRef.current?.observe(row)
    }
    return () => {
      rowsRef.current.delete(row)
      observerRef.current?.unobserve(row)
    }
  }, [scrollerRef])
  // The first rows render at once, so a thread never opens blank. Later pages load beyond the screen, so their rows
  // start empty, at the average height so far, and only the ones near the reader render.
  const heightsRef = useRef({ total: 0, rows: 0 })
  const startHeight = useCallback(() => {
    const { total, rows } = heightsRef.current
    return rows ? Math.round(total / rows) : null
  }, [])
  useEffect(() => () => {
    observerRef.current?.disconnect()
    observerRef.current = null
  }, [])
  const value = useMemo(() => ({ observe, startHeight }), [observe, startHeight])
  return <RowObserverContext.Provider value={value}>{children}</RowObserverContext.Provider>
}

/** Whether some of the reader's selected text is in a row. */
export function hasSelection(row: Element): boolean {
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed && selection.containsNode(row, true))
}

/**
 * Call before a row's page unloads. A row with focus would take it along, and the keyboard would stop scrolling, so
 * the list gets it instead.
 */
export function moveFocusToList(scroller: HTMLElement): void {
  if (!scroller.hasAttribute('tabindex')) scroller.tabIndex = -1
  scroller.focus({ preventScroll: true })
}

/** Whether removing a row would take away something the reader is using. */
function inUse(row: HTMLElement): boolean {
  if (row.contains(document.activeElement) || row.querySelector('[role="dialog"], [aria-expanded="true"]')) return true
  return hasSelection(row)
}

/**
 * One row of a timeline. Far from the screen it becomes an empty box of the same height, so scrolling, jumps and the
 * reader's place keep working, and renders again as the reader comes back. It stays rendered while it is in use: the
 * live reply (`keep`), a focused or selected row, or one the reader has opened something in.
 *
 * Don't also put `content-visibility: auto` on a row. The browser would keep the empty row's height after its content
 * renders, then grow the row later without keeping the reader's place.
 *
 * An empty row takes over its content's `rowProps`, so it can still be found by its id. `label` is what a screen reader
 * finds in an empty row; reaching it scrolls it into view, which renders it.
 */
export function NearbyRow({ rowProps, label, keep = false, className, children }: {
  rowProps: Record<string, string>
  label: string
  keep?: boolean
  className?: string
  children: ReactNode
}) {
  const observer = useContext(RowObserverContext)
  const ref = useRef<HTMLDivElement>(null)
  const usedRef = useRef(false)
  /** The height of an empty row, or null while it is rendered. */
  const [emptyHeight, setEmptyHeight] = useState<number | null>(() => observer?.startHeight() ?? null)
  useEffect(() => {
    const row = ref.current
    if (!observer || !row) return
    return observer.observe(row, (near, height) => {
      if (near) setEmptyHeight(null)
      else if (height > 0 && !usedRef.current && !inUse(row)) setEmptyHeight(current => current ?? height)
    })
  }, [observer])
  const empty = emptyHeight !== null && !keep
  return (
    <div
      ref={ref}
      {...(empty ? rowProps : {})}
      className={className}
      data-nearby-row={empty ? 'empty' : ''}
      style={empty ? { height: emptyHeight } : undefined}
      // What the reader opens or changes in a row is lost if the row is removed, so it stays until its page unloads.
      onClickCapture={() => { usedRef.current = true }}
    >
      {empty ? <span className="sr-only">{label}</span> : children}
    </div>
  )
}
