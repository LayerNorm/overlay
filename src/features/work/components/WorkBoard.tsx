'use client'

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ItemContextMenu } from '@overlay/ui/primitives'
import type { WorkItem, WorkStatus } from '@overlay/app-core'
import { WORK_STATUS_LABELS } from '@/shared/work/status'
import { columnsByStatus } from '@/shared/work/query'
import { keyboardMove, neighborsForSlot, slotFromPointer } from '../lib/work-state'
import { useTaskMenu } from './useTaskMenu'
import { useWorkData } from './WorkDataProvider'
import { StatusPicker } from './WorkPickers'
import { Avatar, DueLabel, StatusIcon, Tag } from './work-ui'

type DropTarget = { status: WorkStatus; slot: number }

const DRAG_THRESHOLD_PX = 6
/** How close to the board's edge a held card scrolls it sideways, and by how much a frame. */
const EDGE_PX = 48
const EDGE_STEP_PX = 12

function Card({
  item,
  today,
  selected,
  held,
  onOpen,
  onPick,
  onKeyMove,
}: {
  item: WorkItem
  today: string
  selected: boolean
  held: boolean
  onOpen: (id: string) => void
  onPick: (event: PointerEvent<HTMLElement>) => void
  onKeyMove: (event: KeyboardEvent<HTMLElement>) => void
}) {
  const { canWork, updateTask, personByPrincipal, viewer } = useWorkData()
  const editable = canWork(item)
  const taskMenu = useTaskMenu()
  const assignee = item.assigneePrincipalId ? personByPrincipal.get(item.assigneePrincipalId) ?? null : null
  const reviewing = item.status === 'review' && viewer && (item.reviewerUserId ?? item.createdBy) === viewer.userId
  return (
    <ItemContextMenu label="Task" groups={() => taskMenu(item)}>
    <article
      tabIndex={0}
      data-testid="work-card"
      data-card-id={item.id}
      data-status={item.status}
      data-travel={item.id}
      data-travel-title={item.title}
      aria-label={item.title}
      aria-current={selected || undefined}
      aria-keyshortcuts={editable ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined}
      onClick={() => onOpen(item.id)}
      onPointerDown={editable ? onPick : undefined}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') { event.preventDefault(); onOpen(item.id) }
        else if (editable && event.altKey && event.key.startsWith('Arrow')) onKeyMove(event)
      }}
      className={`work-card ${held ? 'opacity-25' : ''}`}
    >
      <span className="work-title block text-[13px] leading-[18px] text-(--foreground)">{item.title}</span>
      {item.blocked || reviewing ? (
        <span className="mt-1.5 flex gap-1.5">
          {item.blocked ? <Tag tone="danger">Blocked</Tag> : null}
          {reviewing ? <Tag tone="attention">Ready for review</Tag> : null}
        </span>
      ) : null}
      <span className="mt-1.5 flex items-center gap-2 text-xs text-(--muted)">
        <StatusPicker status={item.status} disabled={!editable} onChange={(status) => void updateTask(item.id, { status })} className="work-status-button -ml-1.5" />
        <span className="flex-1" />
        <DueLabel dueDate={item.dueDate} done={item.status === 'done'} today={today} />
        <Avatar person={assignee} size={20} />
      </span>
    </article>
    </ItemContextMenu>
  )
}

/**
 * The board: a column per status. Drag a card to another column or to a new place in its own column; the keyboard
 * does the same with Alt and the arrow keys, and the status button on each card opens a menu.
 */
export function WorkBoard({
  items,
  today,
  selectedId,
  onOpen,
}: {
  items: WorkItem[]
  today: string
  selectedId: string | null
  onOpen: (id: string) => void
}) {
  const { moveTask } = useWorkData()
  const columns = useMemo(() => columnsByStatus(items), [items])
  const [dragId, setDragId] = useState<string | null>(null)
  const [target, setTarget] = useState<DropTarget | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const focusAfterMove = useRef<string | null>(null)
  const board = useRef<HTMLDivElement>(null)

  // A card that moved keeps the keyboard focus it had.
  useEffect(() => {
    const id = focusAfterMove.current
    if (!id) return
    focusAfterMove.current = null
    board.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)?.focus()
  }, [columns])

  /** The column and place under a point, counting every card but the held one. */
  function targetAt(x: number, y: number, id: string): DropTarget | null {
    for (const column of board.current?.querySelectorAll<HTMLElement>('[data-column]') ?? []) {
      const box = column.getBoundingClientRect()
      if (x < box.left || x > box.right) continue
      const middles = [...column.querySelectorAll<HTMLElement>('[data-card-id]')]
        .filter((card) => card.dataset.cardId !== id)
        .map((card) => { const spot = card.getBoundingClientRect(); return spot.top + spot.height / 2 })
      const status = column.dataset.column as WorkStatus
      // Only agents propose: nothing is dropped into Proposed, and a proposal stays there until it is approved.
      if (status === 'proposed' && items.find((item) => item.id === id)?.status !== 'proposed') return null
      return { status, slot: slotFromPointer(middles, y) }
    }
    return null
  }

  /** Whether the card was let go somewhere new. */
  function drop(id: string, { status, slot }: DropTarget): boolean {
    const all = columns.find((column) => column.status === status)?.items ?? []
    const ordered = all.filter((item) => item.id !== id)
    if (all.findIndex((item) => item.id === id) === slot) return false
    void moveTask(id, { status, ...neighborsForSlot(ordered, slot) })
    return true
  }

  // The latest of both, for a drag that started before the board last changed.
  const live = useRef({ targetAt, drop })
  useEffect(() => { live.current = { targetAt, drop } })
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  /** Lifts a card off the board once the pointer moves. Touch scrolls instead; the status button moves a card there. */
  function pick(event: PointerEvent<HTMLElement>, id: string) {
    if (event.button !== 0 || event.pointerType === 'touch' || (event.target as HTMLElement).closest('button')) return
    const card = event.currentTarget
    const box = card.getBoundingClientRect()
    const start = { x: event.clientX, y: event.clientY }
    let point = start
    let hand: HTMLElement | null = null
    let place: DropTarget | null = null
    let frame = 0

    const follow = () => {
      if (!hand) return
      hand.style.left = `${box.left + point.x - start.x}px`
      hand.style.top = `${box.top + point.y - start.y}px`
      const next = live.current.targetAt(point.x, point.y, id)
      if (next?.status !== place?.status || next?.slot !== place?.slot) setTarget(next)
      place = next
    }
    const scroll = () => {
      const area = board.current?.parentElement
      const edges = area?.getBoundingClientRect()
      if (area && edges) {
        const step = point.x > edges.right - EDGE_PX ? EDGE_STEP_PX : point.x < edges.left + EDGE_PX ? -EDGE_STEP_PX : 0
        if (step) { area.scrollLeft += step; follow() }
      }
      frame = window.requestAnimationFrame(scroll)
    }
    const move = (moved: globalThis.PointerEvent) => {
      point = { x: moved.clientX, y: moved.clientY }
      if (!hand) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < DRAG_THRESHOLD_PX) return
        hand = document.createElement('div')
        hand.className = 'work-drag'
        hand.style.width = `${box.width}px`
        hand.setAttribute('aria-hidden', 'true')
        const copy = card.cloneNode(true) as HTMLElement
        for (const name of ['data-card-id', 'data-testid', 'data-travel', 'tabindex']) copy.removeAttribute(name)
        hand.append(copy)
        document.body.append(hand)
        setDragId(id)
        frame = window.requestAnimationFrame(scroll)
      }
      follow()
    }
    const finish = () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape, true)
      stopDrag.current = null
      setDragId(null)
      setTarget(null)
    }
    const putBack = () => {
      const held = hand
      if (!held) return
      const home = card.getBoundingClientRect()
      const from = held.getBoundingClientRect()
      held.animate([{ transform: 'none' }, { transform: `translate(${home.left - from.left}px, ${home.top - from.top}px)` }], { duration: 280, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
        .finished.finally(() => held.remove()).catch(() => undefined)
    }
    const cancel = () => { finish(); putBack() }
    const escape = (pressed: globalThis.KeyboardEvent) => {
      if (pressed.key !== 'Escape' || !hand) return
      pressed.stopPropagation()
      cancel()
    }
    const up = () => {
      finish()
      if (!hand) return
      // The click that ends a drag must not open the task.
      const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault() }
      window.addEventListener('click', swallow, { capture: true, once: true })
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 0)
      if (!place || !live.current.drop(id, place)) { putBack(); return }
      // The card travels from here to its new place; `Travel` removes this once it does.
      hand.dataset.travelOrigin = id
      const held = hand
      window.setTimeout(() => held.remove(), 1500)
    }
    stopDrag.current = () => { finish(); hand?.remove() }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape, true)
  }

  function moveWithKeys(event: KeyboardEvent<HTMLElement>, id: string) {
    const direction = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[event.key as 'ArrowUp']
    if (!direction) return
    event.preventDefault()
    const move = keyboardMove(columns, id, direction)
    if (!move || (move.status === 'proposed' && items.find((item) => item.id === id)?.status !== 'proposed')) return
    const column = columns.find((entry) => entry.status === move.status)
    const count = (column?.items.length ?? 0) + (column?.items.some((item) => item.id === id) ? 0 : 1)
    setAnnouncement(`Moved to ${WORK_STATUS_LABELS[move.status]}, position ${move.position + 1} of ${count}`)
    focusAfterMove.current = id
    void moveTask(id, { status: move.status, afterId: move.afterId, beforeId: move.beforeId })
  }

  return (
    <div ref={board} className="flex h-full min-w-min snap-x select-none snap-mandatory gap-2.5 px-3 sm:snap-none sm:px-5" data-testid="work-board">
      <div role="status" aria-live="polite" className="sr-only">{announcement}</div>
      {columns.map((column) => {
        const over = target?.status === column.status
        // The held card stays in its column; places count the others only.
        const others = column.items.filter((item) => item.id !== dragId)
        let slotIndex = 0
        return (
          <section
            key={column.status}
            data-testid={`work-column-${column.status}`}
            data-column={column.status}
            data-over={over}
            aria-label={`${WORK_STATUS_LABELS[column.status]}, ${column.items.length} tasks`}
            className="work-column flex min-h-0 shrink-0 basis-[82vw] snap-start flex-col px-1.5 pb-1.5 sm:min-w-42 sm:flex-1 sm:shrink sm:basis-0"
          >
            <header className="soft-title shrink-0 !px-2" data-travel={`head:${column.status}`}>
              <StatusIcon status={column.status} />
              <span className="truncate">{WORK_STATUS_LABELS[column.status]}</span>
              <span className="font-normal text-(--muted) tabular-nums">{column.items.length}</span>
            </header>
            <div className="-mx-1 flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-14 pt-1">
              {column.items.map((item) => {
                const isHeld = item.id === dragId
                const marker = !isHeld && over && target.slot === slotIndex
                if (!isHeld) slotIndex += 1
                return (
                  <div key={item.id} className="flex flex-col gap-2">
                    {marker ? <div className="mx-2 h-0.5 rounded bg-(--foreground)/40" aria-hidden /> : null}
                    <Card
                      item={item}
                      today={today}
                      selected={item.id === selectedId}
                      held={isHeld}
                      onOpen={onOpen}
                      onPick={(event) => pick(event, item.id)}
                      onKeyMove={(event) => moveWithKeys(event, item.id)}
                    />
                  </div>
                )
              })}
              {over && target.slot >= others.length && others.length > 0 ? <div className="mx-2 h-0.5 rounded bg-(--foreground)/40" aria-hidden /> : null}
            </div>
          </section>
        )
      })}
    </div>
  )
}
