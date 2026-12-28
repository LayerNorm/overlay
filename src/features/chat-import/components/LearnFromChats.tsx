'use client'

import { useState } from 'react'
import { Lightbulb, Loader2 } from 'lucide-react'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, toast } from '@overlay/ui/primitives'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { Tick } from './ChatPickerDialog'
import { ImportRow } from './ExportFiles'

const reason = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

/** Suggests memories from chats imported from export files. Runs only when asked, and saves only what is ticked. */
export function LearnFromChats() {
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null)
  const [suggestions, setSuggestions] = useState<string[] | null>(null)
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [saved, setSaved] = useState<number | null>(null)
  const picked = suggestions?.filter((text) => !left.has(text)) ?? []

  const suggest = async () => {
    setBusy('reading')
    try {
      const found = await overlayAppClient.memory.suggestFromImports()
      if (found.suggestions.length) { setLeft(new Set()); setSuggestions(found.suggestions) }
      else toast('Nothing new to remember in your imported chats.')
    } catch (error) {
      toast.error(reason(error, 'Couldn’t read your chats. Try again.'))
    } finally {
      setBusy(null)
    }
  }
  const save = async () => {
    setBusy('saving')
    let count = 0
    try {
      for (const content of picked) {
        await overlayAppClient.memory.create({ content, source: 'manual', actor: 'user', tags: ['chat-import'] })
        count += 1
      }
      setSuggestions(null)
      toast(`Saved ${count} ${count === 1 ? 'memory' : 'memories'}.`)
    } catch (error) {
      // What was saved leaves the list, so trying again saves only the rest.
      const done = new Set(picked.slice(0, count))
      setSuggestions((current) => current?.filter((text) => !done.has(text)) ?? null)
      toast.error(reason(error, 'Couldn’t save every memory. Try again.'))
    } finally {
      setSaved((current) => (current ?? 0) + count || null)
      setBusy(null)
    }
  }

  return (
    <div className="overflow-hidden rounded-[18px] bg-(--soft-group)">
      <ImportRow icon={<Lightbulb size={16} strokeWidth={1.75} />} title="Learn from imported chats"
        detail={saved ? `${saved} ${saved === 1 ? 'memory' : 'memories'} saved` : 'Suggests memories for you to review. Uses your AI budget'}
        end={(
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void suggest()}>
            {busy === 'reading' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> : null}
            {busy === 'reading' ? 'Reading' : saved ? 'Run again' : 'Suggest memories'}
          </Button>
        )} />
      <Dialog open={suggestions !== null} onOpenChange={(open) => { if (!open && busy !== 'saving') setSuggestions(null) }}>
        <DialogContent>
          <DialogTitle className="pr-8 text-base font-semibold">Suggested memories</DialogTitle>
          <DialogDescription className="text-sm text-(--muted)">Only what you tick is saved. You can change it later in Settings → Memories.</DialogDescription>
          <div className="max-h-[50dvh] divide-y divide-(--soft-line) overflow-y-auto rounded-[18px] bg-(--soft-group)">
            {suggestions?.map((text) => (
              // overlay:button-style: The whole row is the checkbox, as in the chat picker.
              <Button key={text} variant="ghost" role="checkbox" aria-checked={!left.has(text)} disabled={busy !== null}
                onClick={() => setLeft((current) => {
                  const next = new Set(current)
                  if (!next.delete(text)) next.add(text)
                  return next
                })}
                className="h-auto w-full items-start justify-start gap-3 whitespace-normal rounded-none px-3.5 py-2.5 text-left text-sm font-normal">
                <span className="mt-0.5"><Tick state={!left.has(text)} /></span><span className="min-w-0 flex-1 wrap-anywhere">{text}</span>
              </Button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setSuggestions(null)}>Cancel</Button>
            <Button variant="primary" size="sm" disabled={busy !== null || !picked.length} onClick={() => void save()}>{busy === 'saving' ? 'Saving' : `Save ${picked.length}`}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
