'use client'

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, FileText, Loader2, Lock, Paperclip, X } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button, Textarea, toast } from '@overlay/ui/primitives'
import { useAutosizeTextarea } from '@overlay/ui/hooks'
import { unstyledTextarea } from '@overlay/ui/control-reset'
import { ImportedAppLogo } from '@/features/chat-import/components/ImportedAppLogo'
import { BRING_MEMORIES_PROMPT } from '@/shared/knowledge/memory-import'
import type { MemoryEntry } from '../hooks/useMemoryImports'
import { MEMORY_FILE_TYPES, readMemoryFile } from '../lib/memory-files'

export const MEMORY_APPS = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/new' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
] as const
export type MemoryApp = (typeof MEMORY_APPS)[number]['id']

const LONG = 300

/** What is being written, pasted or attached, so its Save button can sit inside or outside the box. */
export function useMemoryDraft() {
  const [text, setText] = useState('')
  const [app, setApp] = useState<MemoryApp | null>(null)
  const [files, setFiles] = useState<{ id: string; name: string; text: string }[]>([])
  const [reading, setReading] = useState(0)

  const copyPrompt = useCallback(async () => {
    try { await navigator.clipboard.writeText(BRING_MEMORIES_PROMPT); return true } catch { return false }
  }, [])
  /** Starts bringing memories over from another AI, or stops when it is the one already chosen. */
  const bring = useCallback((next: MemoryApp) => {
    setApp(next === app ? null : next)
    if (next === app) return
    void copyPrompt().then(copied => { if (!copied) toast.error('Couldn’t copy the prompt. Try Copy again.') })
  }, [app, copyPrompt])
  const addFiles = useCallback(async (chosen: Iterable<File>) => {
    const list = [...chosen]
    setReading(count => count + list.length)
    await Promise.all(list.map(async file => {
      try {
        const read = await readMemoryFile(file)
        setFiles(current => [...current, { id: crypto.randomUUID(), name: file.name, text: read }])
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `Couldn’t read ${file.name}.`)
      } finally {
        setReading(count => count - 1)
      }
    }))
  }, [])
  const removeFile = useCallback((id: string) => setFiles(current => current.filter(file => file.id !== id)), [])
  const clear = useCallback(() => { setText(''); setApp(null); setFiles([]) }, [])

  const all = [text.trim(), ...files.map(file => file.text)].filter(Boolean).join('\n\n')
  const entry: MemoryEntry | null = all && !reading ? { text: all, from: app ?? (files.length && !text.trim() ? 'file' : undefined) } : null
  return { text, setText, app, bring, copyPrompt, files, addFiles, removeFile, reading: reading > 0, length: all.length, entry, clear }
}
export type MemoryDraft = ReturnType<typeof useMemoryDraft>

/** Where people add to memory: a sentence, everything another AI knows, or files. Used in Settings and onboarding. */
export function MemoryComposer({ draft, disabled = false, rows = 1, placeholder, onSubmit, action }: {
  draft: MemoryDraft
  disabled?: boolean
  rows?: number
  placeholder: string
  onSubmit(): void
  /** The Save button, when it belongs inside the box. */
  action?: ReactNode
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const captionId = useId()
  const app = MEMORY_APPS.find(({ id }) => id === draft.app)
  useAutosizeTextarea(input, draft.text)
  // Ready for the reply to be pasted.
  useEffect(() => { if (draft.app) input.current?.focus() }, [draft.app])
  return (
    <div>
      <div data-over={over || undefined}
        className="rounded-[18px] bg-(--soft-group) transition-shadow focus-within:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_16%,transparent)] data-over:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_30%,transparent)]"
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={event => {
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          setOver(false)
          if (!disabled) void draft.addFiles(event.dataTransfer.files)
        }}>
        <Textarea ref={input} aria-label="Add to memory" aria-describedby={captionId} rows={rows} value={draft.text} disabled={disabled}
          placeholder={app ? `Paste ${app.name}’s reply here` : placeholder}
          onChange={event => draft.setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && draft.entry) { event.preventDefault(); onSubmit() } }}
          className={unstyledTextarea('block max-h-[180px] min-h-[46px] w-full resize-none overflow-y-auto px-4 pt-3.5 pb-1 text-sm leading-[21px] text-(--foreground) placeholder:text-(--muted)')} />
        {app ? (
          <div className="mx-2 mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl bg-(--soft-press) py-2 pr-2 pl-3 text-[12.5px] leading-[17px]">
            <span className="min-w-0 flex-1 basis-60">I copied a prompt that asks {app.name} for everything it knows about you. Send it there, then paste the reply here.</span>
            <span className="flex items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => void draft.copyPrompt().then(copied => copied ? toast('Prompt copied.') : toast.error('Couldn’t copy the prompt.'))}>Copy again</Button>
              <Button variant="outline" size="sm" asChild><a href={app.url} target="_blank" rel="noreferrer">Open {app.name}<ExternalLink size={14} /></a></Button>
            </span>
          </div>
        ) : null}
        {draft.files.length || draft.reading ? (
          <ul className="flex flex-wrap gap-1.5 px-3 pt-1 pb-1">
            {draft.files.map(file => (
              <li key={file.id} className="flex h-7 max-w-full items-center gap-1.5 rounded-[9px] bg-(--soft-press) pr-1 pl-2.5 text-xs">
                <FileText size={13} className="shrink-0 text-(--muted)" /><span className="truncate">{file.name}</span>
                <Button variant="ghost" size="icon-xs" className="size-5" aria-label={`Remove ${file.name}`} disabled={disabled} onClick={() => draft.removeFile(file.id)}><X size={12} /></Button>
              </li>
            ))}
            {draft.reading ? <li role="status" className="flex h-7 items-center gap-1.5 px-1 text-xs text-(--muted)"><Loader2 size={13} className="animate-spin motion-reduce:animate-none" />Reading</li> : null}
          </ul>
        ) : null}
        <div className="flex items-center gap-0.5 px-2 pt-1.5 pb-2">
          <Button variant="ghost" size="icon-sm" aria-label="Add files" title="Add files" disabled={disabled} onClick={() => picker.current?.click()}><Paperclip size={16} strokeWidth={1.75} /></Button>
          <span className="pr-1.5 pl-2 text-[12.5px] text-(--muted) max-sm:hidden">Bring from</span>
          {MEMORY_APPS.map(({ id, name }) => (
            <Button key={id} variant="ghost" size="icon-sm" title={name} aria-label={`Bring memories from ${name}`} aria-pressed={draft.app === id} disabled={disabled}
              className={cn(draft.app === id && 'bg-(--soft-press)')} onClick={() => draft.bring(id)}><ImportedAppLogo source={id} size={17} /></Button>
          ))}
          <span className="flex-1" />
          {draft.length > LONG ? <span className="pr-2.5 text-[12.5px] text-(--muted) tabular-nums">{draft.length.toLocaleString('en-US')} characters</span> : null}
          {action}
        </div>
        {/* overlay:raw-control: The browser's file picker has no shared control; the paperclip button opens it. */}
        {/* eslint-disable-next-line no-restricted-syntax */}
        <input ref={picker} type="file" multiple hidden accept={MEMORY_FILE_TYPES} onChange={event => {
          void draft.addFiles([...event.target.files ?? []])
          event.target.value = ''
        }} />
      </div>
      <p id={captionId} data-note className="mx-1 mt-2 flex items-center gap-1.5 text-xs text-(--muted)"><Lock size={13} className="shrink-0" aria-hidden />Only you can see what you add. I split and sort it for you.</p>
    </div>
  )
}
