'use client'

import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { Tooltip, TooltipContent, TooltipTrigger } from '@overlay/ui/primitives'
import { THREAD_ACTIVITY_LABELS, leadingThreadActivity, summarizeThreadActivity, type ThreadActivity, type ThreadActivityStatus } from '@/shared/agents/thread-activity'

/** Threads named in an agent's tooltip; the rest are counted. */
const TIP_THREADS = 6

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

/** What an agent's threads need, worn on the corner of its avatar like an app badge. */
export function AgentStatusBadge({ activity, shape }: { activity?: ThreadActivity[]; shape?: string }) {
  const lead = activity ? leadingThreadActivity(activity) : undefined
  const ref = usePopOnChange<HTMLSpanElement>(lead === undefined ? undefined : lead ? `${lead.status}:${lead.status === 'needs_input' ? lead.count : ''}` : null)
  if (!lead) return null
  return <span ref={ref} className="agent-badge" data-status={lead.status} data-shape={shape}><Mark status={lead.status} count={lead.count} /></span>
}

/** The same thing in words, for the agent's accessible name. */
export function agentStatusText(activity?: ThreadActivity[]): string {
  return summarizeThreadActivity(activity ?? []).map((item) => `${item.count} ${item.label}`).join(', ')
}

/**
 * Hovering or focusing an agent names the threads its badge is about, beside the sidebar. `titleOf` returns null while
 * a title is still loading.
 */
export function AgentStatusTip({ activity, titleOf, children }: {
  activity?: ThreadActivity[]
  titleOf(conversationId: string): string | null
  children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  const lines = summarizeThreadActivity(activity ?? []).flatMap(({ status }) => (activity ?? []).filter((item) => item.status === status))
  return (
    <Tooltip open={open && lines.length > 0} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" align="center" sideOffset={14} collisionPadding={8} className="agent-status-tip">
        {lines.slice(0, TIP_THREADS).map((item) => (
          <span key={item.conversationId} className="flex gap-2.5 px-2.5 pb-[7px] pt-1.5">
            <span className="grid h-[18px] w-3 shrink-0 place-items-center"><Mark status={item.status} /></span>
            <span className="min-w-0">
              <span className="block max-w-[230px] truncate text-[13px] font-medium leading-[18px] text-(--foreground)">
                {titleOf(item.conversationId) ?? <span className="ui-skeleton-line my-1 block h-2.5 w-32 rounded-sm" aria-label="Loading title" />}
              </span>
              <span className="block text-xs font-normal leading-4 text-(--muted)">{THREAD_ACTIVITY_LABELS[item.status]}</span>
            </span>
          </span>
        ))}
        {lines.length > TIP_THREADS ? <span className="block px-2.5 pb-1.5 text-xs font-normal text-(--muted)">and {lines.length - TIP_THREADS} more</span> : null}
      </TooltipContent>
    </Tooltip>
  )
}
