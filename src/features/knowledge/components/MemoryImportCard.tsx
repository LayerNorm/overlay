'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Brain, CircleCheck, Clock, Loader2, X } from 'lucide-react'
import { Button, Progress } from '@overlay/ui/primitives'
import type { MemoryImport } from '../hooks/useMemoryImports'
import { memoryCount } from '../lib/memory-topics'

function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [live])
  return now
}

/** How an import is going. It runs on the server, so this only shows it. */
export function MemoryImportCard({ row, viewing, onView, onUndo, onDismiss, onUpgrade }: {
  row: MemoryImport
  /** The list shows only what this import added. */
  viewing: boolean
  onView(): void
  onUndo(): void
  onDismiss(): void
  onUpgrade(): void
}) {
  const now = useNow(row.state === 'waiting')
  const minutes = Math.max(1, Math.ceil(((row.resumeAt ?? now) - now) / 60_000))
  const soFar = row.added ? `Added ${memoryCount(row.added)} so far` : 'Reading what you added'
  const [icon, title, detail]: [ReactNode, string, string | null] =
    row.state === 'waiting' ? [<Clock key="i" size={16} strokeWidth={1.75} />, soFar, `That’s a lot at once. The rest continues by itself in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`]
      : row.state === 'full' ? [<Brain key="i" size={16} strokeWidth={1.75} />, row.added ? `Added ${memoryCount(row.added)}` : 'Your memory is full', 'Free holds 500 memories. Upgrade and I’ll add the rest.']
        : row.state === 'done' ? [<CircleCheck key="i" size={16} strokeWidth={1.75} className="text-emerald-500" />,
          row.added ? `Added ${memoryCount(row.added)}` : row.skipped ? 'You already had all of it' : 'There was nothing to remember in that',
          row.added && row.skipped ? `Skipped ${row.skipped.toLocaleString('en-US')} you already had.` : null]
          : [<Loader2 key="i" size={16} strokeWidth={1.75} className="animate-spin motion-reduce:animate-none" />, soFar, 'You can close Settings. This keeps going.']
  const over = row.state === 'done' || row.state === 'full'
  return (
    <div role="status" className="rounded-[18px] bg-(--soft-group) px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="shrink-0 text-(--muted)">{icon}</span>
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-medium text-(--foreground) tabular-nums">{title}</p>
          {detail ? <p className="text-[12.5px] leading-[17px] text-(--muted)">{detail}</p> : null}
        </div>
        {over ? (
          <div className="flex items-center gap-1">
            {row.added ? <Button variant="ghost" size="sm" onClick={onUndo}>Undo</Button> : null}
            {row.state === 'full' ? <Button variant="primary" size="sm" onClick={onUpgrade}>Upgrade</Button>
              : row.added ? <Button variant="outline" size="sm" onClick={onView}>{viewing ? 'Show all' : 'View'}</Button> : null}
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}><X size={15} /></Button>
          </div>
        ) : null}
      </div>
      {over ? null : <Progress value={row.pieces ? Math.max(3, row.piecesDone / row.pieces * 100) : 0} aria-label="Adding your memories" className="mt-3 h-1 bg-(--soft-press)" />}
    </div>
  )
}
