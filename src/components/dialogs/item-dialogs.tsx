'use client'

import { useState, useSyncExternalStore } from 'react'
import type { ScopedResourceKind } from '@overlay/app-core'
import {
  Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input, toast,
} from '@overlay/ui/primitives'
import { MoveToWorkspaceDialog } from '@/components/layout/MoveToWorkspaceDialog'
import { ShareDialog } from '@/components/share/ShareDialog'
import type { ScopedItem } from '@/hooks/use-scope-item-actions'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import type { ShareDialogResource } from '@/shared/share/share-dialog-resource'

type Request =
  | { kind: 'rename'; name: string; maxLength: number; save(name: string): void }
  | { kind: 'share'; workspaceId: string; resource: ShareDialogResource }
  | { kind: 'move'; resource: ScopedResourceKind; item: ScopedItem }

let current: { request: Request; open: boolean; key: number } | null = null
const listeners = new Set<() => void>()
const change = (next: typeof current) => {
  current = next
  for (const listener of listeners) listener()
}
const show = (request: Request) => change({ request, open: true, key: (current?.key ?? 0) + 1 })
// The words stay while the dialog closes.
const close = () => { if (current) change({ ...current, open: false }) }
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Asks for a new name where the name itself can't be edited in place. */
export function renameItem(name: string, save: (name: string) => void, maxLength = 120): void {
  show({ kind: 'rename', name, maxLength, save })
}

export function shareItem(workspaceId: string, resource: ShareDialogResource): void {
  show({ kind: 'share', workspaceId, resource })
}

export function moveItemToWorkspace(resource: ScopedResourceKind, item: ScopedItem): void {
  show({ kind: 'move', resource, item })
}

function RenameForm({ name, maxLength, save }: { name: string; maxLength: number; save(name: string): void }) {
  const [value, setValue] = useState(name)
  const next = value.trim()
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        close()
        if (next && next !== name) save(next)
      }}
    >
      <Input aria-label="Name" autoFocus value={value} maxLength={maxLength} onFocus={(event) => event.target.select()}
        onChange={(event) => setValue(event.target.value)} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={!next}>Rename</Button>
      </DialogFooter>
    </form>
  )
}

function MoveDialog({ open, resource, item }: { open: boolean; resource: ScopedResourceKind; item: ScopedItem }) {
  const [busy, setBusy] = useState(false)
  const move = async (withAgent: boolean) => {
    setBusy(true)
    try {
      await overlayAppClient.scope.move(resource, item._id, 'workspace', { withAgent })
      close()
      toast.success('Moved to Workspace')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not move this.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <MoveToWorkspaceDialog open={open} resource={resource} items={[item]} busy={busy} onCancel={close}
      onConfirm={({ withAgent }) => void move(withAgent)} />
  )
}

/** The dialogs that item menus open. Mounted once for the app, so they outlive the row whose menu opened them. */
export function ItemDialogsHost() {
  const shown = useSyncExternalStore(subscribe, () => current, () => null)
  if (!shown) return null
  const { request, open, key } = shown
  if (request.kind === 'share') {
    return <ShareDialog key={key} isOpen={open} onClose={close} workspaceId={request.workspaceId} resource={request.resource} />
  }
  if (request.kind === 'move') return <MoveDialog key={key} open={open} resource={request.resource} item={request.item} />
  return (
    <Dialog key={key} open={open} onOpenChange={(next) => { if (!next) close() }}>
      <DialogContent className="max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Rename</DialogTitle></DialogHeader>
        <RenameForm name={request.name} maxLength={request.maxLength} save={request.save} />
      </DialogContent>
    </Dialog>
  )
}
