'use client'

import { useMemo, useState } from 'react'
import { Check, Minus, Search } from 'lucide-react'
import { cn } from '@overlay/ui'
import {
  Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Progress,
} from '@overlay/ui/primitives'
import { chatDay, plural } from '../lib/apps'

export type PickableChat = { id: string; title: string; updatedAt: number; folder: string | null }

const RANGES = [{ days: null, label: 'All time' }, { days: 365, label: 'Last year' }, { days: 90, label: 'Last 3 months' }] as const
const DAY_MS = 86_400_000
const ROW_PX = 38
/** Rows drawn above and below what is visible. An export can hold thousands of chats. */
const EXTRA_ROWS = 12
const LIST_PX = 380

type Row = { kind: 'all'; key: string; label: string; ids: string[] } | { kind: 'chat'; key: string; chat: PickableChat; inFolder: boolean }

function pickerRows(shown: readonly PickableChat[], filtered: boolean): Row[] {
  if (!shown.length) return []
  if (!shown.some(chat => chat.folder)) return [
    { kind: 'all', key: '*', label: filtered ? 'All shown' : 'All chats', ids: shown.map(chat => chat.id) },
    ...shown.map((chat): Row => ({ kind: 'chat', key: chat.id, chat, inFolder: false })),
  ]
  const folders = new Map<string, PickableChat[]>()
  for (const chat of shown) {
    const folder = chat.folder ?? 'No folder'
    folders.set(folder, [...folders.get(folder) ?? [], chat])
  }
  return [...folders].flatMap(([folder, chats]): Row[] => [
    { kind: 'all', key: `folder:${folder}`, label: folder, ids: chats.map(chat => chat.id) },
    ...chats.map((chat): Row => ({ kind: 'chat', key: chat.id, chat, inFolder: true })),
  ])
}

/** A square tick inside a row that is itself the checkbox. */
export function Tick({ state }: { state: boolean | 'mixed' }) {
  return (
    <span aria-hidden className={cn('grid size-[17px] shrink-0 place-items-center rounded-[5px] border border-(--muted-light)',
      state && 'border-(--foreground) bg-(--foreground) text-(--background)')}>
      {state === 'mixed' ? <Minus size={12} strokeWidth={3} /> : state ? <Check size={12} strokeWidth={3} /> : null}
    </span>
  )
}

/** Choosing which chats to import. Everything offered starts ticked. */
export function ChatPickerDialog({ title, note, chats, saving, onImport, onClose }: {
  title: string
  note: string
  chats: readonly PickableChat[]
  saving: { done: number; total: number } | null
  onImport(ids: string[]): void
  onClose(): void
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(chats.map(chat => chat.id)))
  const [words, setWords] = useState('')
  const [days, setDays] = useState<number | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [openedAt] = useState(() => Date.now())
  const rows = useMemo(() => {
    const wanted = words.trim().toLowerCase()
    const shown = chats.filter(chat => (days === null || openedAt - chat.updatedAt <= days * DAY_MS)
      && (!wanted || `${chat.title} ${chat.folder ?? ''}`.toLowerCase().includes(wanted)))
    return pickerRows(shown, days !== null || Boolean(wanted))
  }, [chats, days, openedAt, words])
  const first = Math.max(0, Math.floor(scrollTop / ROW_PX) - EXTRA_ROWS)
  const drawn = rows.slice(first, first + Math.ceil(LIST_PX / ROW_PX) + EXTRA_ROWS * 2)
  const set = (ids: readonly string[], on: boolean) => setPicked(current => {
    const next = new Set(current)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    return next
  })
  const stateOf = (ids: readonly string[]): boolean | 'mixed' => {
    const count = ids.filter(id => picked.has(id)).length
    return count === 0 ? false : count === ids.length ? true : 'mixed'
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="flex max-h-[min(640px,calc(100dvh-32px))] w-[min(560px,calc(100vw-32px))] flex-col gap-0 overflow-hidden rounded-[20px] p-0" showCloseButton={!saving}>
        <div className="px-5 pb-3 pt-[18px]">
          <DialogTitle className="pr-8 text-base font-semibold">{title}</DialogTitle>
          <DialogDescription className="mt-0.5 text-[13px] text-(--muted)">{note}</DialogDescription>
        </div>
        <div className="px-5 pb-2">
          <div className="relative">
            <Search aria-hidden size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-(--muted)" />
            <Input value={words} onChange={event => { setWords(event.target.value); setScrollTop(0) }} placeholder="Search" aria-label="Search chats"
              className="h-9 rounded-xl border-0 bg-(--soft-group) pl-9 text-sm" />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="When">
            {RANGES.map(range => (
              <FilterChip key={range.label} on={days === range.days} onClick={() => { setDays(range.days); setScrollTop(0) }}>{range.label}</FilterChip>
            ))}
          </div>
        </div>
        <div key={`${words}:${days}`} onScroll={event => setScrollTop(event.currentTarget.scrollTop)} style={{ height: LIST_PX }}
          className="min-h-0 shrink overflow-y-auto px-3 pb-2" inert={Boolean(saving)}>
          {rows.length ? (
            <div style={{ paddingTop: first * ROW_PX, paddingBottom: Math.max(0, rows.length - first - drawn.length) * ROW_PX }}>
              {drawn.map(row => {
                const state = row.kind === 'all' ? stateOf(row.ids) : picked.has(row.chat.id)
                return (
                  <Button key={row.key} variant="ghost" role="checkbox" aria-checked={state} style={{ height: ROW_PX }}
                    onClick={() => (row.kind === 'all' ? set(row.ids, state !== true) : set([row.chat.id], !state))}
                    className={cn('w-full justify-start gap-[11px] rounded-[9px] px-2 text-left text-sm font-normal text-(--foreground)',
                      row.kind === 'all' && 'font-medium', row.kind === 'chat' && row.inFolder && 'pl-7')}>
                    <Tick state={state} />
                    <span className="min-w-0 flex-1 truncate">{row.kind === 'all' ? row.label : row.chat.title}</span>
                    <span className="shrink-0 text-[12.5px] font-normal text-(--muted)">
                      {row.kind === 'all' ? row.ids.length.toLocaleString('en-US') : chatDay(row.chat.updatedAt)}
                    </span>
                  </Button>
                )
              })}
            </div>
          ) : <p className="p-6 text-center text-sm text-(--muted)">No chats match.</p>}
        </div>
        <div className="flex items-center gap-2 border-t border-(--border) px-5 py-3.5">
          {saving ? (
            <div className="min-w-0 flex-1" role="status">
              <p className="text-[13px] text-(--muted)">Importing {plural(saving.total, 'chat')}</p>
              <Progress value={saving.total ? saving.done / saving.total * 100 : 0} aria-label="Importing" className="mt-2" />
            </div>
          ) : <>
            <span className="min-w-0 flex-1 truncate text-[13px] text-(--muted)" aria-live="polite">
              {picked.size ? `${picked.size.toLocaleString('en-US')} of ${chats.length.toLocaleString('en-US')} selected` : 'Nothing selected'}
            </span>
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button variant="primary" size="sm" disabled={!picked.size}
              onClick={() => onImport(chats.filter(chat => picked.has(chat.id)).map(chat => chat.id))}>
              {picked.size ? `Import ${plural(picked.size, 'chat')}` : 'Import'}
            </Button>
          </>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function FilterChip({ on, onClick, children }: { on: boolean; onClick(): void; children: string }) {
  return (
    <Button variant="ghost" aria-pressed={on} onClick={onClick}
      className={cn('h-[30px] rounded-full bg-(--soft-group) px-3 text-[13px] font-normal text-(--muted)', on && 'bg-(--surface-subtle) text-(--foreground)')}>
      {children}
    </Button>
  )
}
