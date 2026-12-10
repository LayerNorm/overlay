'use client'

import type { ReactNode } from 'react'
import { ContextMeter } from '@overlay/chat-react'

/**
 * Under the message box: where the thread runs (or the usual note) on the left, and what is about the next message on
 * the right (the queue and steer keys sit inside the box, beside its button), so the box itself only holds the message. Whether the thread is synced is always last on the right.
 */
export function ComposerBelow({ left, contextUsage, controls }: {
  left: ReactNode
  contextUsage?: { usedTokens: number; contextWindow: number } | null
  controls: ReactNode
}) {
  // Shown only when something in it shows, so an empty row never pushes the box up from the bottom of the page.
  return (
    <div data-composer-below className="mt-1.5 hidden min-h-6 min-w-0 items-center gap-0.5 px-1 has-[>:not(:empty)]:flex">
      {/* Its parts are items of this row, so sync (`order-last`) comes after everything on the right. */}
      {left}
      <div className="order-1 ml-auto flex h-6 shrink-0 items-center gap-1.5 text-[11px] text-(--muted-light) empty:hidden">
        {contextUsage ? <ContextMeter {...contextUsage} /> : null}
        {controls}
      </div>
    </div>
  )
}
