'use client'

import type { ReactNode } from 'react'
import { ContextMeter } from '@overlay/chat-react'

/**
 * Under the message box: where the thread runs (or the usual note) on the left, and what is about the next message on
 * the right, so the box itself only holds the message. Whether the thread is synced is always last on the right.
 */
export function ComposerBelow({ left, queueing, steerKey, contextUsage, controls }: {
  left: ReactNode
  /** A reply is running and something is typed. */
  queueing: boolean
  steerKey: string
  contextUsage?: { usedTokens: number; contextWindow: number } | null
  controls: ReactNode
}) {
  return (
    // With nothing on either side the row takes no space, so the gap under the box matches its sides.
    <div data-composer-below className="mt-1.5 flex min-h-6 min-w-0 items-center gap-0.5 px-1 has-[>div:only-child:empty]:hidden">
      {/* Its parts are items of this row, so sync (`order-last`) comes after everything on the right. */}
      {left}
      <div className="order-1 ml-auto flex h-6 shrink-0 items-center gap-1.5 text-[11px] text-(--muted-light) empty:hidden">
        {queueing ? <span className="max-sm:hidden">↵ queue · {steerKey}↵ steer</span> : null}
        {contextUsage ? <ContextMeter {...contextUsage} /> : null}
        {controls}
      </div>
    </div>
  )
}
