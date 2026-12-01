'use client'

import { Button } from '@overlay/ui/primitives'
import { TIMELINE_GAP_ATTRIBUTE } from './timeline-scroll'

/** Stands in for messages that aren't loaded. They load by themselves as the reader gets close; the button is for anyone who can't scroll. */
export function TimelineLoader({ label, loadingLabel, loading, gap = false, onLoad }: {
  label: string
  loadingLabel: string
  loading: boolean
  gap?: boolean
  onLoad: () => void
}) {
  return (
    <div className="flex justify-center" {...(gap ? { [TIMELINE_GAP_ATTRIBUTE]: '' } : {})}>
      <Button
        variant="ghost"
        type="button"
        onClick={onLoad}
        disabled={loading}
        className="my-2 h-auto rounded-lg bg-(--surface-subtle) px-3 py-1.5 text-xs font-normal text-(--muted) hover:bg-(--surface-muted) disabled:opacity-60"
      >
        {loading ? loadingLabel : label}
      </Button>
    </div>
  )
}
