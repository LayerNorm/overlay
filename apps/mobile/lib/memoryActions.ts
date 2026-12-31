import { Alert } from 'react-native'
import { memoryCount } from '../../../src/shared/knowledge/memory-list'
import { showToast } from '../components/motion/Toast'
import { removeMemories, restoreMemories, shareMemories, type MemoryItem } from '../services/memoryService'
import { errorText } from './errorText'

/** Deletes the ones this person may delete, with Undo. False when nothing was deleted. */
export async function forgetMemories(workspaceId: string, items: readonly MemoryItem[]): Promise<boolean> {
  const ids = items.filter(item => item.canDelete).map(item => item.memoryId)
  if (!ids.length) {
    Alert.alert('Not deleted', 'Only the person who saved it can delete it.')
    return false
  }
  try {
    const gone = await removeMemories(workspaceId, ids)
    showToast({
      text: gone.length === 1 ? 'Forgotten' : `${memoryCount(gone.length)} deleted`,
      undo: () => void restoreMemories(workspaceId, gone).then(
        back => { if (back < gone.length) Alert.alert('Not all of them came back', 'Free holds 500 memories.') },
        (reason: unknown) => Alert.alert('They did not come back', errorText(reason, 'Check your connection and try again.')),
      ),
    })
    return true
  } catch (reason) {
    Alert.alert('Not deleted', errorText(reason, 'Check your connection and try again.'))
    return false
  }
}

/** Asks first: sharing can't be taken back. `onDone` runs once they are shared. */
export function askToShare(workspaceId: string, workspaceName: string, items: readonly MemoryItem[], onDone?: () => void): void {
  const many = items.length > 1
  Alert.alert(many ? `Share ${memoryCount(items.length)}?` : 'Share this memory?', `Everyone in ${workspaceName} will see ${many ? 'them, and their agents can use them' : 'it, and their agents can use it'}. This can’t be undone.`, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Share',
      onPress: () => void shareMemories(workspaceId, items.map(item => item.memoryId)).then(
        () => { showToast({ text: `Shared with ${workspaceName}` }); onDone?.() },
        (reason: unknown) => Alert.alert('Not shared', errorText(reason, 'Check your connection and try again.')),
      ),
    },
  ])
}
