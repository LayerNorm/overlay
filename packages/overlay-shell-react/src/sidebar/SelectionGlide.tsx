'use client'

import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { cn } from '@overlay/ui'

const MARK = 'data-glide-row'

/** The fold a row is in, while that fold is still opening. */
function openingFold(row: HTMLElement): HTMLElement | null {
  const fold = row.closest<HTMLElement>('.fold')
  const content = fold?.firstElementChild
  return fold && content && fold.offsetHeight < content.scrollHeight - 1 ? fold : null
}

/** Where a row sits in the list, ignoring transforms so a row that is still travelling is measured where it lands. */
function placeOf(row: HTMLElement, root: HTMLElement) {
  let top = 0
  let left = 0
  let node: HTMLElement | null = row
  while (node && node !== root) {
    top += node.offsetTop
    left += node.offsetLeft
    node = node.offsetParent as HTMLElement | null
  }
  return node === root ? { top, left, width: row.offsetWidth, height: row.offsetHeight } : null
}

/**
 * One highlight behind a list that slides to whichever row is selected. Rows mark themselves with `data-active="true"`
 * (or `aria-checked="true"` / `aria-pressed="true"` with `selector`); until this mounts they show their own background.
 */
export function SelectionGlide({ children, className, selector = '[data-active="true"]', highlightClassName }: {
  children: ReactNode
  className?: string
  selector?: string
  highlightClassName?: string
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const root = rootRef.current
    const highlight = highlightRef.current
    if (!root || !highlight || typeof MutationObserver === 'undefined') return
    let current: HTMLElement | null = null

    const place = () => {
      // The deepest selected row wins: a section can be selected along with the item open inside it.
      const rows = Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((row) => row.offsetHeight > 0 && !row.closest(".fold[data-open='false']"))
      const next = rows.at(-1) ?? null
      // Rows in a fold that is still opening show their own background, which the fold clips; this would cover the rows below.
      if (next && openingFold(next)) {
        current?.removeAttribute(MARK)
        highlight.style.transition = 'none'
        highlight.style.opacity = '0'
        current = null
        return
      }
      const spot = next ? placeOf(next, root) : null
      if (next !== current) {
        current?.removeAttribute(MARK)
        if (spot) next?.setAttribute(MARK, '')
      }
      if (!next || !spot) {
        highlight.style.opacity = '0'
        current = null
        return
      }
      // It slides between rows, but follows a row that only moved because the list around it changed.
      // Closing a fold hands its selection to the row that closed it at once.
      const slides = current !== null && current !== next && !current.closest(".fold[data-open='false']")
      highlight.style.transition = slides ? '' : 'none'
      highlight.style.transform = `translate(${spot.left}px, ${spot.top}px)`
      highlight.style.width = `${spot.width}px`
      highlight.style.height = `${spot.height}px`
      highlight.style.borderRadius = getComputedStyle(next).borderRadius
      highlight.style.opacity = '1'
      current = next
    }

    place()
    const changes = new MutationObserver(place)
    changes.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-active', 'aria-checked', 'aria-pressed'] })
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    sizes?.observe(root)
    return () => {
      changes.disconnect()
      sizes?.disconnect()
      current?.removeAttribute(MARK)
    }
  }, [selector])

  return (
    <div ref={rootRef} className={cn('selection-glide', className)}>
      <span ref={highlightRef} aria-hidden className={cn('selection-glide-highlight', highlightClassName)} />
      {children}
    </div>
  )
}
