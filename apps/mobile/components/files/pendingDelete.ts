import { AccessibilityInfo, Alert, AppState } from 'react-native'
import { appJson } from '../../services/appApi'
import { errorText } from '../../lib/errorText'
import { createStore } from '../../lib/store'
import { showToast, UNDO_MS } from '../motion/Toast'

/** A little longer than the toast stays, so Undo works for as long as it can be seen. */
const HOLD_MS = UNDO_MS + 800
const HOLD_READER_MS = 11_000

const hidden = createStore<ReadonlySet<string>>(new Set())
let waiting: { commit: () => void } | null = null

function hide(id: string, on: boolean) {
  const next = new Set(hidden.get())
  if (on) next.add(id)
  else next.delete(id)
  hidden.set(next)
}

/** Files that are gone from the lists because they were just deleted. */
export const useDeletedFiles = (): ReadonlySet<string> => hidden.use()

/**
 * Takes a file off every list at once and deletes it for good when the toast has gone. It lives outside the screens, so
 * leaving the page doesn't cancel it, and leaving the app deletes right away.
 */
export function deleteWithUndo(file: { _id: string; name: string }, workspaceId: string): void {
  waiting?.commit()
  const id = file._id
  hide(id, true)
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  const finish = () => {
    if (settled) return false
    settled = true
    clearTimeout(timer)
    leaving.remove()
    if (waiting === mine) waiting = null
    return true
  }
  const commit = () => {
    if (!finish()) return
    void appJson('/api/v1/files', { workspaceId, method: 'DELETE', json: { fileId: id } }).catch((cause) => {
      hide(id, false)
      Alert.alert(`Could not delete “${file.name}”`, errorText(cause, 'Try again in a moment.'))
    })
  }
  const mine = { commit }
  waiting = mine
  const leaving = AppState.addEventListener('change', (state) => { if (state === 'background') commit() })
  timer = setTimeout(commit, HOLD_MS)
  void AccessibilityInfo.isScreenReaderEnabled().catch(() => false).then((reader) => {
    if (!reader || settled) return
    clearTimeout(timer)
    timer = setTimeout(commit, HOLD_READER_MS)
  })
  showToast({
    text: `Deleted “${file.name}”`,
    icon: 'trash',
    undo: () => {
      if (finish()) hide(id, false)
      else showToast({ text: 'It was already deleted' })
    },
  })
}
