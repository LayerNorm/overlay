import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { deleteArchived, restoreArchived, runBulkWith, type RemoveApp } from '@/shared/archive/archived-actions'
import type { ArchivedItem, BulkOutcome } from '@/shared/archive/archived-items'
import { dispatchChatDeleted, dispatchChatModified } from '@/shared/chat/chat-title'

type NativePersonalRestore = (item: ArchivedItem) => Promise<void>

function isPersonalChatRestore(item: ArchivedItem): boolean {
  return item.kind === 'chat' && (item.conversationType ?? 'personal') === 'personal'
}

/** Puts one archived item back, and tells the chat lists that are open. */
export async function restoreArchivedItem(
  item: ArchivedItem,
  workspaceId: string | null,
  restoreNativePersonal?: NativePersonalRestore,
): Promise<void> {
  if (item.restoreLocal) return item.restoreLocal()
  if (restoreNativePersonal && isPersonalChatRestore(item)) return restoreNativePersonal(item)
  await restoreArchived(overlayAppClient, item, workspaceId)
  if (item.kind !== 'chat') return
  dispatchChatModified({
    chat: {
      _id: item.id,
      title: item.name,
      lastModified: Date.now(),
      conversationType: item.conversationType === 'channel' || item.conversationType === 'dm' ? item.conversationType : 'personal',
      scope: item.scope ?? 'personal',
      workspaceId: item.workspaceId,
    },
  })
}

/** Deletes one archived item for good. Only ever called on rows from the Archived list. */
export async function deleteArchivedItem(item: ArchivedItem, workspaceId: string | null, removeApp?: RemoveApp): Promise<void> {
  if (item.restoreLocal) throw new Error('Delete local threads from their own menu')
  for (const chatId of await deleteArchived(overlayAppClient, item, workspaceId, removeApp)) dispatchChatDeleted({ chatId })
}

export function runBulk(
  items: readonly ArchivedItem[],
  mode: 'restore' | 'delete',
  workspaceId: string | null,
  restoreNativePersonal?: NativePersonalRestore,
  removeApp?: RemoveApp,
): Promise<BulkOutcome> {
  return runBulkWith(items, mode, (item) => (
    mode === 'delete'
      ? deleteArchivedItem(item, workspaceId, removeApp)
      : restoreArchivedItem(item, workspaceId, restoreNativePersonal)
  ))
}
