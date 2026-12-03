'use client'

import { useState } from 'react'
import { Cloud, CloudOff } from 'lucide-react'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import type { SyncChoice } from './useLocalThreadSync'

/**
 * The Sync switch of a thread on this computer (internal/develop/private-threads.md), always last on the right of the
 * row under the message box. Off, the thread is saved only here. On, a copy is kept in the person's workspace so they
 * can read it on any device; turning it on in a folder asks whether to mirror the folder too.
 */

function MiniSwitch({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`flex h-[13px] w-[22px] shrink-0 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none ${on ? 'bg-(--foreground)/55' : 'bg-(--foreground)/15'}`}>
      <span className={`size-[9px] rounded-full bg-(--background) transition-transform motion-reduce:transition-none ${on ? 'translate-x-[9px]' : ''}`} />
    </span>
  )
}

export function SyncSwitch({ synced, folder, disabled, onTurnOn, onTurnOff }: {
  synced: boolean
  /** The thread's folder on this computer, if it has one. */
  folder: string | null
  disabled?: boolean
  onTurnOn(choice: SyncChoice): void
  onTurnOff(): void
}) {
  const [asking, setAsking] = useState(false)
  const [stopping, setStopping] = useState(false)
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        role="switch"
        aria-checked={synced}
        aria-label="Sync this thread to the cloud"
        title={synced ? 'Saved to your workspace. You can read it on any device.' : 'Saved only on this computer.'}
        disabled={disabled}
        className={`order-last h-6 shrink-0 gap-1.5 px-1.5 text-[11px] font-normal ${synced ? 'text-(--foreground)' : 'text-(--muted)'}`}
        onClick={() => {
          if (synced) setStopping(true)
          else if (folder) setAsking(true)
          else onTurnOn('thread')
        }}
      >
        {synced ? <Cloud size={12} strokeWidth={1.75} /> : <CloudOff size={12} strokeWidth={1.75} />}
        <span>{synced ? 'Synced' : 'Sync'}</span>
        <MiniSwitch on={synced} />
      </Button>
      {folder ? (
        <SyncChoiceDialog
          open={asking}
          folder={folder}
          onCancel={() => setAsking(false)}
          onChoose={(choice) => { setAsking(false); onTurnOn(choice) }}
        />
      ) : null}
      <ConfirmDialog
        isOpen={stopping}
        title="Stop syncing?"
        description="The copy in your workspace is deleted. The thread stays on this computer, and any folder already uploaded stays in Overlay Files."
        confirmLabel="Stop syncing"
        destructive
        onCancel={() => setStopping(false)}
        onConfirm={() => { setStopping(false); onTurnOff() }}
      />
    </>
  )
}

const CHOICES: ReadonlyArray<{ id: SyncChoice; label: string; text: (name: string) => string }> = [
  {
    id: 'folder',
    label: 'Thread and folder',
    text: (name) => `Uploads ${name} to Overlay Files and updates it after each turn. The thread keeps working in the folder on this computer.`,
  },
  { id: 'thread', label: 'Thread only', text: () => 'The folder stays on this computer. Elsewhere the thread can be read, not its files.' },
]

function SyncChoiceDialog({ open, folder, onCancel, onChoose }: {
  open: boolean
  folder: string
  onCancel(): void
  onChoose(choice: SyncChoice): void
}) {
  const [choice, setChoice] = useState<SyncChoice>('folder')
  const name = folder.split('/').filter(Boolean).at(-1) ?? folder
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel() }}>
      <DialogContent className="max-w-[440px] gap-3">
        <DialogTitle className="text-[15px] font-medium">Sync this thread</DialogTitle>
        <DialogDescription className="text-[13px] text-(--muted)">
          It works in <strong className="font-medium text-(--foreground)">{name}</strong>, a folder on this computer.
        </DialogDescription>
        <div role="radiogroup" aria-label="What to sync" className="mt-1 flex flex-col gap-1.5">
          {CHOICES.map((option) => (
            <Button
              key={option.id}
              variant="ghost"
              role="radio"
              aria-checked={choice === option.id}
              onClick={() => setChoice(option.id)}
              className={`h-auto w-full items-start justify-start gap-3 whitespace-normal rounded-[10px] border p-3 text-left font-normal ${choice === option.id ? 'border-(--muted) bg-(--surface-subtle)' : 'border-(--border)'}`}
            >
              <span aria-hidden className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] border-(--muted-light)">
                {choice === option.id ? <span className="size-2 rounded-full bg-(--foreground)" /> : null}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-(--foreground)">{option.label}</span>
                <span className="text-xs leading-[18px] text-(--muted)">{option.text(name)}</span>
              </span>
            </Button>
          ))}
        </div>
        <div className="mt-1 flex justify-end gap-1.5">
          <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" onClick={() => onChoose(choice)}>Sync</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** In the sidebar: a thread on this computer that isn't synced. */
export function NotSyncedMark() {
  return <CloudOff size={12} strokeWidth={1.75} aria-label="Not synced" className="shrink-0 text-(--muted-light)" />
}
