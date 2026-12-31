import type { KnowledgeFile } from '@overlay/app-core'
import { appJson, getRequestWorkspaceId } from '../services/appApi'
import { getFile, getFileAfter } from '../services/filesService'
import { getKnowledgeFileContent } from '../services/knowledgeService'
import { getFileType, isEditableType } from '@overlay/app-core/file-viewer'

/** Past this an uploaded text file is kept in parts, none of which is the whole file. */
const WHOLE_BYTES = 850_000

/** An uploaded file that is text through and through, so its own bytes can be read and written here. */
export const isStoredText = (file: KnowledgeFile): boolean =>
  Boolean(file.downloadUrl) && (isEditableType(file.name) || getFileType(file.name) === 'csv') && (file.sizeBytes ?? Infinity) <= WHOLE_BYTES

/** Text that can be changed here: not words pulled out of a PDF, and not something an agent handed over as finished. */
export const isEditableText = (file: KnowledgeFile): boolean =>
  file.kind !== 'output' && (!file.downloadUrl || Boolean(file.textInObjectStore) || isStoredText(file))

/** A preview is a few lines, so a large file isn't worth downloading for one. */
const PREVIEW_BYTES = 200_000
const PREVIEW_CHARS = 1_200
const AT_ONCE = 3

const loaded = new Map<string, string>()
const queue: Array<() => Promise<void>> = []
let running = 0

function next() {
  while (running < AT_ONCE && queue.length) {
    running++
    void queue.shift()!().finally(() => {
      running--
      next()
    })
  }
}

const keyOf = (file: KnowledgeFile) => `${getRequestWorkspaceId()}:${file._id}:${file.updatedAt}`
const isStored = (file: KnowledgeFile) => Boolean(file.downloadUrl || file.textInObjectStore)

/** The first lines of a file, if they are already here. */
export const loadedPreview = (file: KnowledgeFile): string | undefined =>
  file.previewText ?? (file.textContent ?? file.content)?.slice(0, PREVIEW_CHARS) ?? loaded.get(keyOf(file))

export const canPreviewText = (file: KnowledgeFile): boolean => (file.sizeBytes ?? 0) <= PREVIEW_BYTES

/** Loads the first lines of a file on screen, a few files at a time. Returns a way to stop waiting for it. */
export function loadPreview(file: KnowledgeFile, onText: (text: string) => void): () => void {
  const key = keyOf(file)
  let wanted = true
  const job = async () => {
    if (!wanted || key !== keyOf(file)) return
    try {
      const text = loaded.get(key) ?? (isStored(file) ? await getKnowledgeFileContent(file._id) : (await getFile(file._id))?.textContent ?? '')
      loaded.set(key, text.slice(0, PREVIEW_CHARS))
      if (loaded.size > 200) loaded.delete(loaded.keys().next().value!)
      if (wanted) onText(text.slice(0, PREVIEW_CHARS))
    } catch {
      // It keeps its symbol.
    }
  }
  queue.push(job)
  next()
  return () => {
    wanted = false
    const at = queue.indexOf(job)
    if (at >= 0) queue.splice(at, 1)
  }
}

/** Replaces a file's text if nobody changed it since `expectedUpdatedAt`, and returns its new version. */
export async function saveFileText(fileId: string, content: string, expectedUpdatedAt: number): Promise<{ updatedAt: number }> {
  const workspaceId = getRequestWorkspaceId()
  await appJson('/api/v1/files', { workspaceId, method: 'PATCH', json: { fileId, content, expectedUpdatedAt } })
  if (getRequestWorkspaceId() !== workspaceId) return { updatedAt: expectedUpdatedAt }
  // The answer doesn't say which version was saved. Someone else's later one must not be taken for ours.
  const file = await getFileAfter(fileId, expectedUpdatedAt)
  const now = file?.textInObjectStore ? await getKnowledgeFileContent(fileId) : file?.textContent ?? file?.content
  if (!file || now !== content) throw new Error('This file was changed somewhere else.')
  return { updatedAt: file.updatedAt }
}
