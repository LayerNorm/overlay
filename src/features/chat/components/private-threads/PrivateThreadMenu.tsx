'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Archive, MoreHorizontal, Search, Trash2, Undo2 } from 'lucide-react'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { useLocalThreadArchive } from '@/components/desktop/useLocalThreadArchive'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { ThreadSearchDialog } from '../timeline/ThreadSearchDialog'
import type { LocalThread } from './private-thread-types'
import { privateThreadSearch } from './search-private-thread'
import type { useLocalThreadSync } from './useLocalThreadSync'
import { undoConfirmText, undoResultText, usePrivateThreadUndo } from './usePrivateThreadUndo'

/** The header menu of a thread on this computer, and what its items open. */
export function PrivateThreadMenu({ bridge, owner, thread, agentName, running, sync, canUndo, canSearch, openMessage }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  thread: LocalThread
  agentName: string
  running: boolean
  sync: ReturnType<typeof useLocalThreadSync>
  canUndo: boolean
  canSearch: boolean
  /** Shows a message, loading it first. False when it is no longer in the thread. */
  openMessage(messageId: string): Promise<boolean>
}) {
  const router = useRouter()
  const threadId = thread.id
  const { setArchived } = useLocalThreadArchive(owner.workspaceId)
  const [deleting, setDeleting] = useState(false)
  const undo = usePrivateThreadUndo({ bridge: canUndo ? bridge : null, owner, threadId, running })
  const [undoing, setUndoing] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const search = useMemo(() => privateThreadSearch({ bridge: canSearch ? bridge : null, owner, threadId, agentName }),
    [agentName, bridge, canSearch, owner, threadId])
  const openResult = (messageId: string) => {
    openMessage(messageId).then((found) => {
      if (!found) toast.error('That message is no longer in this thread.')
    }, (error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t open that message. Try again.'))
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" aria-label="Thread options" className={FLOATING_BUTTON}><MoreHorizontal size={16} /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {canSearch ? (
            <DropdownMenuItem onSelect={() => setSearchOpen(true)} className="gap-2 text-xs">
              <Search size={14} strokeWidth={1.75} />
              Search in thread
            </DropdownMenuItem>
          ) : null}
          {undo.checkpoint ? (
            <DropdownMenuItem disabled={running} onSelect={() => setUndoing(true)} className="gap-2 text-xs">
              <Undo2 size={14} strokeWidth={1.75} />
              Undo last file changes
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => {
            setArchived(threadId, true)
            toast('Archived', { action: { label: 'Undo', onClick: () => setArchived(threadId, false) } })
            router.replace(`${window.location.pathname}?agent=${encodeURIComponent(thread.agentId)}`)
          }} className="gap-2 text-xs">
            <Archive size={14} strokeWidth={1.75} />
            Archive
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDeleting(true)} className="gap-2 text-xs text-destructive">
            <Trash2 size={14} strokeWidth={1.75} />
            Delete from this computer
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {canSearch ? <ThreadSearchDialog open={searchOpen} onOpenChange={setSearchOpen} search={search} onOpenResult={openResult} /> : null}
      <ConfirmDialog
        isOpen={undoing && Boolean(undo.checkpoint)}
        title="Undo the last file changes?"
        description={undo.checkpoint ? undoConfirmText(undo.checkpoint.files, agentName) : ''}
        confirmLabel="Undo changes"
        onCancel={() => setUndoing(false)}
        onConfirm={() => {
          setUndoing(false)
          void undo.run().then((result) => {
            if (result) toast.success(undoResultText(result))
            else toast.error('Those changes were already undone, or a later turn changed files.')
          }, (error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t undo the changes.'))
        }}
      />
      <ConfirmDialog
        isOpen={deleting}
        title="Delete this thread?"
        description={sync.synced
          ? 'It is removed from this computer, and its synced copy is deleted. This can’t be undone.'
          : 'It is removed from this computer. It isn’t synced, so it has no other copy and this can’t be undone.'}
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeleting(false)
          void bridge.call('localThreads.delete', { owner, threadId }).then(() => {
            // Its synced copy goes with it.
            if (sync.synced) void sync.turnOff()
            router.replace(`${window.location.pathname}?agent=${encodeURIComponent(thread.agentId)}`)
          }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Couldn’t delete the thread.'))
        }}
      />
    </>
  )
}
