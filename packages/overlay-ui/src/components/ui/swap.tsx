'use client'

import { Component, createRef, type ReactNode } from 'react'
import { cn } from '../../utils/cn'

const EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
const OUT_MS = 200
const IN_MS = 280
/** Rows past this many come in with the last one. */
const MAX_STEPS = 9

export type SwapProps = {
  /** What is showing. When it changes, the old content leaves and the new content comes in. */
  id: string
  /** Where the new content is: below or above (y), or to the right or left (x), of the old. */
  axis?: 'x' | 'y'
  position?: number
  distance?: number
  /** Move the new content as one piece instead of row by row. */
  whole?: boolean
  className?: string
  children: ReactNode
}

const still = () => typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The rows to bring in one after another: the first level that has more than one thing in it. */
function rowsOf(root: HTMLElement): HTMLElement[] {
  let level = [root]
  for (let depth = 0; depth < 5; depth++) {
    const next = level.flatMap((node) => Array.from(node.children) as HTMLElement[]).filter((node) => node.offsetHeight > 0 && !node.hasAttribute('aria-hidden'))
    if (next.length === 0) return level
    if (next.length > 2) return next
    level = next
  }
  return level
}

/**
 * Moves what was showing out while what replaced it moves in: a sidebar's list, a title, a step's label. The children stay
 * mounted, so their state is kept. Its parent must be positioned.
 */
export class Swap extends Component<SwapProps> {
  private root = createRef<HTMLDivElement>()

  getSnapshotBeforeUpdate(previous: SwapProps): HTMLElement | null {
    const root = this.root.current
    if (!root || previous.id === this.props.id || typeof root.animate !== 'function' || still()) return null
    const old = root.cloneNode(true) as HTMLElement
    old.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
    return old
  }

  componentDidUpdate(previous: SwapProps, _state: unknown, old: HTMLElement | null) {
    const root = this.root.current
    if (!root || !old) return
    const { axis = 'y', distance = 14, position = 0 } = this.props
    const direction = position >= (previous.position ?? 0) ? 1 : -1
    const shift = (amount: number) => (axis === 'x' ? `translateX(${amount}px)` : `translateY(${amount}px)`)

    root.parentElement?.querySelectorAll('[data-swap-leaving]').forEach((node) => node.remove())
    old.dataset.swapLeaving = ''
    old.setAttribute('aria-hidden', 'true')
    old.inert = true
    Object.assign(old.style, { position: 'absolute', top: `${root.offsetTop}px`, left: `${root.offsetLeft}px`, width: `${root.offsetWidth}px`, pointerEvents: 'none' })
    root.before(old)
    const leaving = old.animate([{ opacity: 1 }, { opacity: 0, transform: shift(-distance * direction) }], { duration: OUT_MS, easing: EASING, fill: 'both' })
    leaving.onfinish = leaving.oncancel = () => old.remove()

    const rows = this.props.whole ? [root] : rowsOf(root)
    rows.forEach((row, index) => row.animate(
      [{ opacity: 0, transform: shift(distance * direction) }, {}],
      { duration: IN_MS, delay: 40 + Math.min(index, MAX_STEPS) * 18, easing: EASING, fill: 'backwards' },
    ))
  }

  render() {
    return <div ref={this.root} className={cn('min-w-0', this.props.className)}>{this.props.children}</div>
  }
}
