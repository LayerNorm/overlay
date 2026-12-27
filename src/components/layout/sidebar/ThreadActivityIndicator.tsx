'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@overlay/ui/primitives'
import { THREAD_ACTIVITY_LABELS, leadingThreadActivity, summarizeThreadActivity, type ThreadActivity, type ThreadActivityStatus } from '@/shared/agents/thread-activity'

/** The sign itself: orange needs an answer, green is finished, a turning ring is working, red failed. */
function Mark({ status, count }: { status: ThreadActivityStatus; count?: number }) {
  return <i aria-hidden className="status-mark" data-status={status}>{status === 'needs_input' && count ? (count > 9 ? '9+' : count) : null}</i>
}

/** Pops a sign when it appears or changes, but not when the page first loads. */
function usePopOnChange<T extends HTMLElement>(value: string | null | undefined) {
  const ref = useRef<T>(null)
  const previous = useRef(value)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = value
    if (before === undefined || !value || before === value) return
    if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    ref.current?.animate?.(
      [{ transform: 'scale(0)' }, { transform: 'scale(1.18)', offset: 0.7 }, { transform: 'scale(1)' }],
      { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
    )
  }, [value])
  return ref
}

/** A thread's status, as one small sign. A reviewed or idle thread is an ordinary row, so it has none. */
export function ThreadActivityIndicator({ status, tooltip = true }: { status?: ThreadActivityStatus; tooltip?: boolean }) {
  const shown = !status || status === 'idle' || status === 'completed' ? null : status
  const ref = usePopOnChange<HTMLSpanElement>(shown)
  if (!shown) return null
  const label = THREAD_ACTIVITY_LABELS[shown]
  const mark = (
    <span ref={ref} className="grid size-4 shrink-0 place-items-center" data-status={shown} role="img" aria-label={label}>
      <Mark status={shown} />
    </span>
  )
  return tooltip ? <DelayedTooltip label={label} side="right" className="shrink-0">{mark}</DelayedTooltip> : mark
}

/** What an agent's threads need, worn on the corner of its avatar like an app badge. `waiting`: the agent itself needs something first. */
export function AgentStatusBadge({ activity, waiting = false, shape }: { activity?: ThreadActivity[]; waiting?: boolean; shape?: string }) {
  const threads = activity ? leadingThreadActivity(activity) : undefined
  const lead = waiting && threads?.status !== 'needs_input' ? { status: 'needs_input' as const, count: 0 } : threads
  const ref = usePopOnChange<HTMLSpanElement>(lead === undefined ? undefined : lead ? `${lead.status}:${lead.status === 'needs_input' ? lead.count : ''}` : null)
  if (!lead) return null
  return <span ref={ref} className="agent-badge" data-status={lead.status} data-shape={shape}><Mark status={lead.status} count={lead.count} /></span>
}

/** The same thing in words, for the agent's accessible name. */
export function agentStatusText(activity?: ThreadActivity[]): string {
  return summarizeThreadActivity(activity ?? []).map((item) => `${item.count} ${item.label}`).join(', ')
}

/** How long the pointer rests on a thread before its card opens. */
const TIP_REST_MS = 400

/**
 * Resting the pointer on a thread shows its full title and status beside the sidebar. Only a pointer that moved onto the
 * row opens it: a row that appears or shifts under a still pointer (a thread just started) and keyboard focus never do.
 */
export function ThreadTip({ title, status, details, children }: {
  title: string
  status?: ThreadActivityStatus
  /** Where it runs and who started it. */
  details?: string
  children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const close = () => {
    clearTimeout(timer.current)
    setOpen(false)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const label = status && status !== 'idle' && status !== 'completed' ? THREAD_ACTIVITY_LABELS[status] : 'Read'
  return (
    <TooltipProvider>
    <Tooltip open={open} onOpenChange={(next) => { if (!next) close() }}>
      <TooltipTrigger
        asChild
        onPointerMove={(event) => {
          if (open || event.pointerType === 'touch' || event.buttons || (event.movementX === 0 && event.movementY === 0)) return
          clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setOpen(true), TIP_REST_MS)
        }}
        onPointerLeave={close}
        onPointerDown={close}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="right" align="center" sideOffset={14} collisionPadding={8} className="thread-tip pointer-events-none">
        <span className="flex gap-2.5 px-2.5 pb-[7px] pt-1.5">
          {label === 'Read' ? null : <span className="grid h-[18px] w-3 shrink-0 place-items-center"><Mark status={status!} /></span>}
          <span className="min-w-0">
            <span className="block wrap-anywhere text-[13px] font-medium leading-[18px] text-(--foreground)">{title}</span>
            <span className="block text-xs font-normal leading-4 text-(--muted)">{[label, details].filter(Boolean).join(' · ')}</span>
          </span>
        </span>
      </TooltipContent>
    </Tooltip>
    </TooltipProvider>
  )
}
