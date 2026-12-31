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

function hide(ids: readonly string[], on: boolean) {
  const next = new Set(hidden.get())
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  hidden.set(next)
}

/** Files that are gone from the lists because they were just deleted. */
export const useDeletedFiles = (): ReadonlySet<string> => hidden.use()

type Deletable = { _id: string; name: string }
const said = (files: readonly Deletable[]) => (files.length === 1 ? `“${files[0]!.name}”` : `${files.length} files`)

/**
 * Takes files off every list at once and deletes them for good when the toast has gone. It lives outside the screens, so
 * leaving the page doesn't cancel it, and leaving the app deletes right away.
 */
export function deleteWithUndo(files: readonly Deletable[], workspaceId: string): void {
  waiting?.commit()
  const ids = files.map((file) => file._id)
  hide(ids, true)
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
    void Promise.allSettled(files.map((file) => appJson('/api/v1/files', { workspaceId, method: 'DELETE', json: { fileId: file._id } }))).then((results) => {
      const kept = files.filter((_, index) => results[index]!.status === 'rejected')
      if (!kept.length) return
      hide(kept.map((file) => file._id), false)
      Alert.alert(`Could not delete ${said(kept)}`, errorText(results.find((result) => result.status === 'rejected')?.reason, 'Try again in a moment.'))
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
    text: `Deleted ${said(files)}`,
    icon: 'trash',
    undo: () => {
      if (finish()) hide(ids, false)
      else showToast({ text: 'Already deleted' })
    },
  })
}
