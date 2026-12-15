'use client'

import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'

export function InlineFollowUp({ suggestions, index, onIndex, onAccept, onDismiss }: {
  suggestions: string[]
  index: number
  onIndex(index: number): void
  onAccept(): void
  onDismiss(): void
}) {
  const count = suggestions.length
  return (
    <div role="group" aria-label="Suggested follow-up" className="flex items-start gap-1 px-3 pt-2 text-(--muted)">
      <Button variant="ghost" type="button" onClick={onAccept}
        className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-md px-1 py-1 text-left text-sm leading-5 font-normal whitespace-normal hover:bg-transparent hover:text-(--foreground)">
        <span aria-live="polite">{suggestions[index]}</span>
        <kbd className="hidden shrink-0 rounded border border-(--border) px-1 text-[10px] leading-4 sm:inline">Tab</kbd>
      </Button>
      <div className="flex shrink-0 items-center gap-0.5 text-xs">
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Previous suggestion" onClick={() => onIndex((index + count - 1) % count)}><ChevronLeft /></Button>
        <span className="tabular-nums">{index + 1}/{count}</span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Next suggestion" onClick={() => onIndex((index + 1) % count)}><ChevronRight /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Dismiss suggestions" onClick={onDismiss}><X /></Button>
      </div>
    </div>
  )
}
