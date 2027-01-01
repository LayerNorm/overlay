'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MoreHorizontal } from 'lucide-react'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { Button, ItemDropdownMenu, toast } from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { renameItem } from '@/components/dialogs/item-dialogs'
import { conversationMenu } from '@/components/menus/conversation-menu'
import { useLocalThreadActions } from '@/components/desktop/useLocalThreadActions'
import { useLocalThreadMarks } from '@/components/desktop/useLocalThreadMarks'
import { announceArchived } from '@/shared/app/archive-toast'
import { moveToCloudRequest } from '@/shared/app/one-shot-request'
import { useLocalThreadArchive } from '@/components/desktop/useLocalThreadArchive'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { roomMessageDomId } from '../collaboration/room-message-view'
import { ThreadFindBar } from '../timeline/ThreadFindBar'
import type { LocalThread } from './private-thread-types'
import { privateThreadSearch } from './search-private-thread'
import { undoConfirmText, undoResultText, usePrivateThreadUndo } from './usePrivateThreadUndo'

/** The header menu of a thread on this computer, and what its items open. */
export function PrivateThreadMenu({ bridge, owner, thread, agentName, running, canUndo, canSearch, openMessage, leaveHref, canMoveToCloud = true }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  thread: LocalThread
  agentName: string
  running: boolean
  canUndo: boolean
  canSearch: boolean
  /** Shows a message, loading it first. False when it is no longer in the thread. */
  openMessage(messageId: string): Promise<boolean>
  /** The page to show once the thread is archived or deleted. Its agent's when unset. */
  leaveHref?: string
  canMoveToCloud?: boolean
}) {
  const router = useRouter()
  const threadId = thread.id
  const { setArchived } = useLocalThreadArchive(owner.workspaceId)
  const [pins, setPinned] = useLocalThreadMarks('pinned', owner.workspaceId)
  const local = useLocalThreadActions(owner.workspaceId)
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

  const leaveThread = () => router.replace(leaveHref ?? `${window.location.pathname}?agent=${encodeURIComponent(thread.agentId)}`)
  const menu = () => conversationMenu({
    onFind: canSearch ? () => setSearchOpen(true) : undefined,
    onUndoFiles: undo.checkpoint ? { disabled: running, run: () => setUndoing(true) } : undefined,
    onRename: local ? () => renameItem(thread.title, (name) => void local.rename(threadId, name)) : undefined,
    pinned: threadId in pins,
    onPin: (pinned) => setPinned(threadId, pinned),
    onMoveToCloud: !canMoveToCloud ? undefined : () => moveToCloudRequest.ask(threadId),
    onArchive: () => {
      setArchived(threadId, true)
      announceArchived({ name: thread.title, undo: async () => setArchived(threadId, false) })
      leaveThread()
    },
    onDelete: local ? () => void local.remove(threadId).then((gone) => { if (gone) leaveThread() }) : undefined,
  })

  return (
    <>
      <ItemDropdownMenu label="Thread options" groups={menu}>
        <Button variant="ghost" aria-label="Thread options" className={FLOATING_BUTTON}><MoreHorizontal size={16} /></Button>
      </ItemDropdownMenu>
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
      {canSearch ? (
        <ThreadFindBar open={searchOpen} onOpenChange={setSearchOpen} conversationId={threadId} search={search}
          rowOf={(id) => document.getElementById(roomMessageDomId(id))} onOpenResult={openResult} />
      ) : null}
    </>
  )
}
