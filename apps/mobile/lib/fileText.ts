import type { KnowledgeFile } from '@overlay/app-core'
import { appJson, getRequestWorkspaceId } from '../services/appApi'
import { getFile } from '../services/filesService'
import { getKnowledgeFileContent } from '../services/knowledgeService'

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
  const file = await getFile(fileId)
  const now = file?.textInObjectStore ? await getKnowledgeFileContent(fileId) : file?.textContent ?? file?.content
  if (!file || now !== content) throw new Error('This file was changed somewhere else.')
  return { updatedAt: file.updatedAt }
}
