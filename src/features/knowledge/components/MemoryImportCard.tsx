'use client'

import { useEffect, useState } from 'react'
import { Brain, CircleCheck, Clock, Loader2, X } from 'lucide-react'
import { Button, Progress } from '@overlay/ui/primitives'
import type { MemoryImport } from '../hooks/useMemoryImports'
import { memoryImportStatus } from '@/shared/knowledge/memory-list'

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
  const { title, detail } = memoryImportStatus(row, now)
  const icon = row.state === 'waiting' ? <Clock size={16} strokeWidth={1.75} /> : row.state === 'full' ? <Brain size={16} strokeWidth={1.75} />
    : row.state === 'done' ? <CircleCheck size={16} strokeWidth={1.75} className="text-emerald-500" />
      : <Loader2 size={16} strokeWidth={1.75} className="animate-spin motion-reduce:animate-none" />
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
