'use client'

import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, CornerDownLeft, ListEnd, Pause, Pencil, X } from 'lucide-react'
import { Button, ItemContextMenu, type MenuGroups } from '@overlay/ui/primitives'
import type { QueuedMessage } from '@/shared/chat/conversation-queue'
import { ComposerRow, ComposerRowButton } from './ComposerRow'

export type ChatComposerQueueControls = {
  /** A response is running, so Enter sends now and Cmd/Ctrl+Enter queues. */
  running: boolean
  items: QueuedMessage[]
  paused: boolean
  onQueueDraft: () => void
  onSteerDraft: () => void
  onSteerItem: (id: string) => void
  onEditItem: (id: string) => void
  onRemoveItem: (id: string) => void
  /** Moves a queued message up (-1) or down (1). */
  onMoveItem: (id: string, by: -1 | 1) => void
}

export function steerShortcutLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl'
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl'
}

/** More than this many messages fold to the first two and "N more". */
const FOLD_ABOVE = 3
const FOLDED_ROWS = 2

const EDIT_BLOCKED = 'Clear the message box to edit'

/** As long as `.composer-row` takes to close. */
const LEAVE_MS = 160

/** The queue with the message that just left it, so its row can close instead of vanishing. */
function useWithLeaving(items: QueuedMessage[]): Array<QueuedMessage & { leaving?: true }> {
  const [previous, setPrevious] = useState(items)
  const [shown, setShown] = useState<Array<QueuedMessage & { leaving?: true }>>(items)
  if (previous !== items) {
    setPrevious(items)
    const kept = new Set(items.map(item => item.id))
    const next: typeof shown = [...items]
    previous.forEach((item, index) => { if (!kept.has(item.id)) next.splice(index, 0, { ...item, leaving: true }) })
    setShown(next)
  }
  const closing = shown.some(item => item.leaving)
  useEffect(() => {
    if (!closing) return
    const timer = window.setTimeout(() => setShown(current => current.filter(item => !item.leaving)), LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [closing, shown])
  return shown
}

/** The messages waiting for the running reply, one line each, at the top of the message box. */
export function ComposerQueueRows({ queue, canEdit }: { queue: ChatComposerQueueControls; canEdit: boolean }) {
  const [showAll, setShowAll] = useState(false)
  const { items } = queue
  const rows = useWithLeaving(items)
  const folds = items.length > FOLD_ABOVE
  if (rows.length === 0) return null
  const shown = folds && !showAll ? rows.slice(0, FOLDED_ROWS) : rows
  const actionsFor = (item: QueuedMessage, index: number): MenuGroups => [
    [
      { id: 'send', label: 'Send now', icon: CornerDownLeft, onSelect: () => queue.onSteerItem(item.id) },
      { id: 'edit', label: 'Edit', icon: Pencil, disabled: !canEdit, onSelect: () => queue.onEditItem(item.id) },
    ],
    [
      items.length > 1 && { id: 'up', label: 'Move up', icon: ArrowUp, disabled: index === 0, onSelect: () => queue.onMoveItem(item.id, -1) },
      items.length > 1 && { id: 'down', label: 'Move down', icon: ArrowDown, disabled: index === items.length - 1, onSelect: () => queue.onMoveItem(item.id, 1) },
    ],
    [{ id: 'remove', label: 'Remove', icon: X, destructive: true, onSelect: () => queue.onRemoveItem(item.id) }],
  ]
  return (
    <div data-composer-queue className="px-1.5 pt-1.5">
      <ol aria-label="Queued messages" className={`m-0 list-none p-0 ${showAll ? 'max-h-56 overflow-y-auto' : ''}`}>
        {shown.map((item) => {
          const index = items.findIndex(candidate => candidate.id === item.id)
          return (
          <ItemContextMenu key={item.id} label="Queued message" groups={() => actionsFor(item, index)}>
            <ComposerRow
              as="li"
              data-leaving={item.leaving ? '' : undefined}
              icon={queue.paused ? Pause : ListEnd}
              note={index !== 0 ? undefined : queue.paused ? 'Paused until you send' : 'Next'}
              actions={
                <>
                  <Button
                    variant="ghost" size="sm" type="button"
                    className="mr-0.5 h-6.5 gap-1.5 rounded-full px-2.5 text-xs font-normal text-(--muted) hover:bg-(--foreground)/7"
                    aria-label="Send now"
                    onClick={() => queue.onSteerItem(item.id)}
                  >
                    <CornerDownLeft size={13} strokeWidth={1.75} />
                    <span className="max-md:hidden">Send now</span>
                  </Button>
                  <ComposerRowButton label={canEdit ? 'Edit' : EDIT_BLOCKED} disabled={!canEdit} onClick={() => queue.onEditItem(item.id)}>
                    <Pencil size={14} strokeWidth={1.75} />
                  </ComposerRowButton>
                  <ComposerRowButton label="Remove" onClick={() => queue.onRemoveItem(item.id)}>
                    <X size={15} strokeWidth={1.75} />
                  </ComposerRowButton>
                </>
              }
            >
              {item.text}
            </ComposerRow>
          </ItemContextMenu>
          )
        })}
      </ol>
      {folds ? (
        <Button
          variant="ghost" type="button" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}
          className="grid h-8 w-full grid-cols-[32px_minmax(0,1fr)] gap-1 rounded-full p-0 text-left text-xs font-normal text-(--muted-light) hover:bg-transparent hover:text-(--foreground)"
        >
          <span className="grid place-items-center">
            {showAll ? <ChevronUp size={14} strokeWidth={1.75} /> : <ChevronDown size={14} strokeWidth={1.75} />}
          </span>
          <span className="px-1">{showAll ? 'Show less' : `${items.length - FOLDED_ROWS} more`}</span>
        </Button>
      ) : null}
    </div>
  )
}
