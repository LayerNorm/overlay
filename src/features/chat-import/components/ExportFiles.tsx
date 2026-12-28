'use client'

import { useRef, useState, type ReactNode } from 'react'
import { BellOff, CircleCheck, ExternalLink, FileArchive, ListOrdered, MoreHorizontal, Trash2 } from 'lucide-react'
import { cn } from '@overlay/ui'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Progress,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { EXPORT_FILE_SOURCES, IMPORTED_CHAT_SOURCE_NAMES, type ExportFileSource } from '@overlay/desktop-bridge/imported-chats'
import type { ExportImport } from '../hooks/useExportImport'
import { EXPORT_APPS, plural } from '../lib/apps'
import { ChatPickerDialog } from './ChatPickerDialog'
import { ImportedAppLogo } from './ImportedAppLogo'

const DAY_MS = 86_400_000

function requestedText(at: number, now: number): string {
  const days = Math.floor(now / DAY_MS) - Math.floor(at / DAY_MS)
  return days <= 0 ? 'Requested today.' : days === 1 ? 'Requested yesterday.' : `Requested ${days} days ago.`
}

/** A row with a square icon, used by Settings → Import and onboarding. */
export function ImportRow({ icon, title, detail, alert = false, end, children }: {
  icon: ReactNode; title: string; detail: ReactNode; alert?: boolean; end?: ReactNode; children?: ReactNode
}) {
  return (
    <div>
      <div className="flex min-h-[58px] items-center gap-3 px-3.5 py-2.5 text-left">
        <span data-row-icon className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-(--surface-subtle) text-(--muted)">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-(--foreground)">{title}</p>
          <div role={alert ? 'alert' : undefined} className={cn('text-[12.5px] leading-[17px] text-(--muted)', alert && 'text-destructive')}>{detail}</div>
        </div>
        {end ? <div className="flex shrink-0 items-center gap-1.5">{end}</div> : null}
      </div>
      {children}
    </div>
  )
}

/**
 * ChatGPT, Claude and Gemini: how to get each export file, and adding it. The file is opened on this device; only the
 * chats the person chooses are copied.
 */
export function ExportFiles({ imports, onView }: {
  imports: ExportImport
  /** Opens an app's chats in Imported. Onboarding leaves it out and shows a tick instead. */
  onView?: (source: ExportFileSource) => void
}) {
  const { overview, reading, problem, picking, saving } = imports
  const [open, setOpen] = useState<ExportFileSource | null>(null)
  const [over, setOver] = useState(false)
  const [removing, setRemoving] = useState<ExportFileSource | null>(null)
  const [now] = useState(() => Date.now())
  const input = useRef<HTMLInputElement>(null)
  const slot = useRef<ExportFileSource | 'any'>('any')
  const choose = (next: ExportFileSource | 'any') => {
    slot.current = next
    input.current?.click()
  }
  const busy = Boolean(reading || saving)

  const row = (source: ExportFileSource) => {
    const app = EXPORT_APPS[source], name = IMPORTED_CHAT_SOURCE_NAMES[source]
    const chats = overview?.sources.find(entry => entry.source === source)?.chats ?? 0
    const requested = overview?.requests.find(entry => entry.source === source)
    const expanded = open === source && !chats && reading?.slot !== source
    let detail: ReactNode = app.wait
    let end: ReactNode = (
      <Button variant="outline" size="sm" aria-expanded={expanded} disabled={overview === undefined} onClick={() => setOpen(expanded ? null : source)}>
        {expanded ? 'Hide' : 'Get export'}
      </Button>
    )
    if (reading?.slot === source) {
      detail = <ReadingFile share={reading.share} />
      end = null
    } else if (chats) {
      detail = `${plural(chats, 'chat')} imported`
      end = onView ? <>
        <Button variant="outline" size="sm" onClick={() => onView(source)}>View</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`}><MoreHorizontal size={16} /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem disabled={busy} onSelect={() => choose(source)} className="gap-2 text-xs"><FileArchive size={14} strokeWidth={1.75} />Add a newer file</DropdownMenuItem>
            <DropdownMenuItem disabled={busy} onSelect={() => setRemoving(source)} className="gap-2 text-xs text-destructive"><Trash2 size={14} strokeWidth={1.75} />Remove these chats</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </> : <span className="inline-flex items-center gap-1.5 text-[12.5px] text-(--muted)"><CircleCheck size={14} className="text-(--success)" />Imported</span>
    } else if (requested && !expanded) {
      detail = `${requestedText(requested.requestedAt, now)} ${app.wait}`
      end = <>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => choose(source)}>Add file</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`}><MoreHorizontal size={16} /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={() => setOpen(source)} className="gap-2 text-xs"><ListOrdered size={14} strokeWidth={1.75} />Show the steps</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => imports.dismiss(source)} className="gap-2 text-xs"><BellOff size={14} strokeWidth={1.75} />Stop waiting for it</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    }
    return (
      <ImportRow key={source} icon={<ImportedAppLogo source={source} />} title={name} detail={detail} end={end}>
        {expanded ? (
          <div className="pb-3.5 pl-[58px] pr-3.5 text-left">
            <ol className="mb-3 flex flex-col gap-[7px] text-[13px] text-(--foreground)">
              {app.steps.map((step, index) => (
                <li key={step} className="flex gap-2.5">
                  <span aria-hidden className="grid size-[19px] shrink-0 place-items-center rounded-full bg-(--surface-subtle) text-[11px] text-(--muted)">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="primary" size="sm" asChild>
                <a href={app.url} target="_blank" rel="noopener noreferrer" onClick={() => imports.request(source)}>
                  {app.open}<ExternalLink size={14} strokeWidth={1.75} aria-hidden />
                </a>
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => choose(source)}>I have the file</Button>
            </div>
          </div>
        ) : null}
      </ImportRow>
    )
  }

  return (
    <>
      {/* eslint-disable-next-line no-restricted-syntax -- overlay:raw-control: Native file picker exposes the browser FileList. */}
      <input ref={input} type="file" accept=".zip,.json,.html,application/zip" className="hidden" aria-hidden tabIndex={-1}
        onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void imports.addFile(file, slot.current)
        }} />
      <div className="divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)">
        {EXPORT_FILE_SOURCES.map(row)}
        <div className={cn('transition-colors', over && 'bg-(--surface-subtle)')}
          onDragOver={event => { if (!busy && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
          onDragLeave={() => setOver(false)}
          onDrop={event => {
            event.preventDefault()
            setOver(false)
            const file = event.dataTransfer.files[0]
            if (file && !busy) void imports.addFile(file, 'any')
          }}>
          <ImportRow icon={<FileArchive size={16} strokeWidth={1.75} />} title="Already have a file?" alert={Boolean(problem)}
            detail={reading?.slot === 'any' ? <ReadingFile share={reading.share} /> : problem ?? 'Drop the export here. I can tell which app it’s from.'}
            end={reading?.slot === 'any' ? null : <Button variant="outline" size="sm" disabled={busy} onClick={() => choose('any')}>Choose file</Button>} />
        </div>
      </div>
      {picking ? (
        <ChatPickerDialog title={`Choose ${IMPORTED_CHAT_SOURCE_NAMES[picking.source]} chats`} chats={picking.chats} saving={saving}
          note={`Only the chats you choose are copied to Overlay.${picking.groupedByDay ? ' Google’s file doesn’t say where a chat ends, so these are grouped by day.' : ''}`}
          onImport={ids => void imports.importChosen(ids)} onClose={imports.closePicker} />
      ) : null}
      <ConfirmDialog
        isOpen={removing !== null}
        title={removing ? `Remove ${IMPORTED_CHAT_SOURCE_NAMES[removing]} chats?` : ''}
        description={removing ? `The imported copies are deleted from Overlay. The originals stay in ${IMPORTED_CHAT_SOURCE_NAMES[removing]}, and threads you continued stay too.` : ''}
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) void imports.remove(removing)
          setRemoving(null)
        }}
      />
    </>
  )
}

function ReadingFile({ share }: { share: number }) {
  return (
    <span role="status" className="block">
      Reading your file
      <Progress value={share * 100} aria-label="Reading your file" className="mt-1.5 bg-(--surface-subtle)" />
    </span>
  )
}
