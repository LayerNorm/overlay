'use client'

import { Component, createRef, type ReactNode } from 'react'

// --motion-press, --motion-travel and --motion-ease (src/app/motion.css).
const PRESS_MS = 140
const TRAVEL_MS = 420
const EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
/** Past this many moving at once, the rest just appear. */
const MAX_MOVING = 60

type Spot = { rect: DOMRect; node: HTMLElement; status: string | undefined; title: string | undefined }
type Before = { spots: Map<string, Spot>; boxes: Map<string, DOMRect> }

export type TravelProps = {
  /** Changes when rows change place. Searching and filtering should leave it alone, so results do not fly around. */
  order: string
  /** Which layout is showing. When it changes, each row becomes its card or bar. */
  view: string
  /** Where each row belongs, for one that moves into a closed group: it flies to that group's title. */
  homes?: ReadonlyMap<string, string>
  className?: string
  children: ReactNode
}

const still = () => typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
const all = (root: HTMLElement, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector))
const at = (rect: DOMRect) => ({ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })

/**
 * Moves what is inside it from where it was to where it now is, instead of letting it jump:
 * - `data-travel="<key>"` marks a row. With `data-status`, a change of status plays as it travels.
 * - `data-travel-box="<key>"` marks a group whose `data-travel-fill` background grows and shrinks with it.
 * - `data-travel-title` is what a row shows while it changes shape between views.
 * - `data-travel-origin="<key>"`, anywhere in the page, is where a dragged row was let go.
 */
export class Travel extends Component<TravelProps> {
  private root = createRef<HTMLDivElement>()

  getSnapshotBeforeUpdate(previous: TravelProps): Before | null {
    const root = this.root.current
    if (!root || (previous.order === this.props.order && previous.view === this.props.view) || still()) return null
    const spots = new Map<string, Spot>()
    for (const node of all(root, '[data-travel]')) {
      const key = node.dataset.travel!
      if (spots.has(key)) continue
      const origin = document.querySelector<HTMLElement>(`[data-travel-origin="${CSS.escape(key)}"]`)
      spots.set(key, { rect: (origin ?? node).getBoundingClientRect(), node, status: node.dataset.status, title: node.dataset.travelTitle })
    }
    return { spots, boxes: new Map(all(root, '[data-travel-box]').map((box) => [box.dataset.travelBox!, box.getBoundingClientRect()])) }
  }

  componentDidUpdate(previous: TravelProps, _state: unknown, before: Before | null) {
    if (previous.order !== this.props.order) document.querySelectorAll('[data-travel-origin]').forEach((origin) => origin.remove())
    if (!before) return
    if (previous.view === this.props.view) this.move(before)
    // The timeline sizes itself right after it mounts; this runs once it has, still before the screen is drawn.
    else queueMicrotask(() => this.reshape(before))
  }

  /** Whether any of it is on screen, before or after. */
  private seen(...rects: DOMRect[]) {
    return rects.some((rect) => rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth)
  }

  private move({ spots, boxes }: Before) {
    const root = this.root.current
    if (!root) return
    const present = new Set<string>()
    let moving = 0
    for (const node of all(root, '[data-travel]')) {
      const key = node.dataset.travel!
      if (present.has(key)) continue
      present.add(key)
      const old = spots.get(key)
      const rect = node.getBoundingClientRect()
      if (moving >= MAX_MOVING || !this.seen(rect, ...(old ? [old.rect] : []))) continue
      if (!old) {
        if (spots.size > 0) node.animate([{ opacity: 0, transform: 'translateY(-12px) scale(0.98)' }, {}], { duration: TRAVEL_MS, easing: EASING })
        moving += 1
        continue
      }
      const changed = old.status !== undefined && old.status !== node.dataset.status
      if (changed) this.replay(node, old.status!)
      const dx = old.rect.left - rect.left
      const dy = old.rect.top - rect.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue
      moving += 1
      if (changed) node.dataset.lifted = ''
      const travel = node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: TRAVEL_MS, easing: EASING })
      if (changed) travel.onfinish = travel.oncancel = () => { delete node.dataset.lifted }
    }
    for (const box of all(root, '[data-travel-box]')) {
      const old = boxes.get(box.dataset.travelBox!)
      const rect = box.getBoundingClientRect()
      if (!old || !rect.height || !old.height) continue
      box.querySelector<HTMLElement>('[data-travel-fill]')?.animate(
        [{ top: `${old.top - rect.top}px`, bottom: `${rect.bottom - old.bottom}px` }, { top: '0px', bottom: '0px' }],
        { duration: TRAVEL_MS, easing: EASING },
      )
    }
    for (const [key, spot] of spots) {
      if (!present.has(key)) this.goHome(key, spot)
    }
  }

  /** A row whose group is closed flies into the group's title. */
  private goHome(key: string, spot: Spot) {
    const home = this.props.homes?.get(key)
    const title = home && home !== spot.status ? this.root.current?.querySelector<HTMLElement>(`[data-travel="head:${CSS.escape(home)}"]`) : null
    if (!title || !this.seen(spot.rect)) return
    const rect = title.getBoundingClientRect()
    const ghost = spot.node.cloneNode(true) as HTMLElement
    ghost.removeAttribute('data-travel')
    ghost.removeAttribute('data-testid')
    ghost.inert = true
    ghost.dataset.lifted = ''
    Object.assign(ghost.style, { ...at(spot.rect), position: 'fixed', margin: '0', zIndex: '40', pointerEvents: 'none' })
    document.body.append(ghost)
    for (const part of [ghost, ...all(ghost, '[data-status]')]) part.dataset.status = home
    this.replay(ghost, spot.status ?? home!)
    ghost.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0, transform: `translate(${rect.left - spot.rect.left}px, ${rect.top - spot.rect.top}px) scale(0.96)` }],
      { duration: TRAVEL_MS * 1.5, easing: EASING, fill: 'forwards' },
    ).finished.finally(() => ghost.remove()).catch(() => undefined)
  }

  /** Starts the row, and its status sign, from the old status so the change to the new one can be seen. */
  private replay(node: HTMLElement, from: string) {
    const parts = [node, ...all(node, '[data-status]')]
    const now = parts.map((part) => part.dataset.status)
    parts.forEach((part) => { part.dataset.status = from })
    void node.offsetWidth
    parts.forEach((part, index) => { part.dataset.status = now[index] })
  }

  private reshape({ spots }: Before) {
    const root = this.root.current
    if (!root?.isConnected) return
    root.scrollTo(0, 0)
    root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TRAVEL_MS, easing: EASING })
    const done = new Set<string>()
    for (const node of all(root, '[data-travel]')) {
      const key = node.dataset.travel!
      const old = spots.get(key)
      if (done.size >= MAX_MOVING) break
      if (!old?.title || done.has(key)) continue
      const rect = node.getBoundingClientRect()
      if (!this.seen(old.rect) || !this.seen(rect)) continue
      done.add(key)
      const ghost = document.createElement('div')
      ghost.className = 'travel-ghost'
      ghost.setAttribute('aria-hidden', 'true')
      ghost.textContent = old.title
      document.body.append(ghost)
      node.animate([{ opacity: 0 }, { opacity: 0 }], TRAVEL_MS)
      ghost.animate([at(old.rect), at(rect)], { duration: TRAVEL_MS, easing: EASING, fill: 'forwards' }).finished
        .then(() => ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: PRESS_MS, fill: 'forwards' }).finished)
        .finally(() => ghost.remove()).catch(() => undefined)
    }
  }

  render() {
    return <div ref={this.root} className={this.props.className}>{this.props.children}</div>
  }
}
