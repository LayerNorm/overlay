import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { createStore } from '../../lib/store'
import { createFolder, uploadFile, type PickedFile, type UploadPlace } from '../../services/fileUploads'

const AT_ONCE = 3
/** How long "Uploaded" stays after the last file. */
const DONE_MS = 2_400

type Item = { file: PickedFile; parentId: string | null; state: 'waiting' | 'sending' | 'done' | 'failed'; reason?: string }
/** Files on their way up. It lives outside the screens, so leaving Files doesn't stop it. */
export type Upload = { place: UploadPlace; label: string; items: readonly Item[] }

const current = createStore<Upload | null>(null)
/** Folders made for this upload, by the path they stand for. One that failed is asked for again. */
const folders = new Map<string, Promise<string>>()
let closing: ReturnType<typeof setTimeout> | undefined

export const useUpload = (workspaceId: string | null): Upload | null => {
  const upload = current.use()
  return upload && upload.place.workspaceId === workspaceId ? upload : null
}

const busy = () => Boolean(current.get()?.items.some((item) => item.state === 'waiting' || item.state === 'sending'))

function change(item: Item, next: Partial<Item>): Item {
  const changed = { ...item, ...next }
  const upload = current.get()
  if (upload) current.set({ ...upload, items: upload.items.map((other) => (other === item ? changed : other)) })
  return changed
}

function folderFor(place: UploadPlace, path: readonly string[], parentId: string | null): Promise<string | null> {
  if (!path.length) return Promise.resolve(parentId)
  const key = JSON.stringify([parentId, ...path])
  const known = folders.get(key)
  if (known) return known
  const made = folderFor(place, path.slice(0, -1), parentId).then((parent) => createFolder(place, path[path.length - 1]!, parent))
  folders.set(key, made)
  made.catch(() => folders.delete(key))
  return made
}

async function work(onDone?: (id: string) => void) {
  for (;;) {
    const upload = current.get()
    const waiting = upload?.items.find((item) => item.state === 'waiting')
    if (!upload || !waiting) return
    const item = change(waiting, { state: 'sending' })
    try {
      const id = await uploadFile(upload.place, item.file, await folderFor(upload.place, item.file.path, item.parentId))
      change(item, { state: 'done' })
      onDone?.(id)
    } catch (cause) {
      change(item, { state: 'failed', reason: errorText(cause, 'Check your connection and try again.') })
    }
  }
}

function run(onDone?: (id: string) => void) {
  clearTimeout(closing)
  void Promise.all(Array.from({ length: AT_ONCE }, () => work(onDone))).then(() => {
    if (busy()) return
    if (current.get()?.items.some((item) => item.state === 'failed')) return
    hapticNotify()
    folders.clear()
    clearTimeout(closing)
    closing = setTimeout(() => { if (!busy()) current.set(null) }, DONE_MS)
  })
}

/** Starts sending files, or adds them to the ones already on their way. */
export function startUpload(place: UploadPlace, files: readonly PickedFile[], parentId: string | null, name: string, onDone?: (id: string) => void): void {
  if (!files.length) return
  const before = current.get()
  const items = files.map((file): Item => ({ file, parentId, state: 'waiting' }))
  const joins = before && busy() && before.place.workspaceId === place.workspaceId && before.place.scope === place.scope
  if (before && busy() && !joins) throw new Error('Wait for your other files to finish uploading.')
  if (!joins) folders.clear()
  current.set(joins ? { ...before, label: `${before.items.length + items.length} files`, items: [...before.items, ...items] } : { place, label: name, items })
  run(onDone)
}

export function retryUpload(): void {
  const upload = current.get()
  if (!upload || busy()) return
  current.set({ ...upload, items: upload.items.map((item) => (item.state === 'failed' ? { ...item, state: 'waiting' } : item)) })
  run()
}

/** Gives up on the files that did not make it. */
export function dismissUpload(): void {
  if (!busy()) current.set(null)
}
