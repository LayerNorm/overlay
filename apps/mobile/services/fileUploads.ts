import { Directory, File, Paths } from 'expo-file-system'
import { FileSystemUploadType, uploadAsync } from 'expo-file-system/legacy'
import { getFileType, isEditableType } from '@overlay/app-core/file-viewer'
import { isExcludedWorkPath } from '../../../src/shared/agents/thread-work'
import { appJson, appRequest } from './appApi'

/** Everything about where a file goes, fixed when it was chosen: the person may have moved on before it is sent. */
export type UploadPlace = { workspaceId: string; scope: 'personal' | 'workspace' }
export type PickedFile = {
  uri: string
  name: string
  mimeType: string
  sizeBytes: number
  /** The picked folder and the ones inside it that lead to this file. */
  path: string[]
}

/** Requests to our own server carry a few megabytes at most; larger files go to storage directly. */
const REQUEST_BYTES = 3_500_000
const MOST_FILES = 1_000

/** Every file in a folder and the folders inside it, without the hidden and generated ones no one means to upload. */
export async function pickFolder(): Promise<{ name: string; files: PickedFile[]; more: boolean } | null> {
  let root: Directory
  try {
    root = await Directory.pickDirectoryAsync()
  } catch (cause) {
    if (/cancel/i.test(String(cause))) return null
    throw cause
  }
  const files: PickedFile[] = []
  const waiting = [{ folder: root, path: [root.name] }]
  while (waiting.length) {
    const { folder, path } = waiting.shift()!
    for (const entry of folder.list()) {
      if (entry.name.startsWith('.') || isExcludedWorkPath(entry.name)) continue
      if (entry instanceof Directory) waiting.push({ folder: entry, path: [...path, entry.name] })
      else if (files.length >= MOST_FILES) return { name: root.name, files, more: true }
      else files.push({ uri: entry.uri, name: entry.name, mimeType: entry.type || 'application/octet-stream', sizeBytes: entry.size, path })
    }
  }
  return { name: root.name, files, more: false }
}

const create = (place: UploadPlace, body: Record<string, unknown>) =>
  appJson<{ id: string }>('/api/v1/files', { workspaceId: place.workspaceId, method: 'POST', json: { scope: place.scope, ...body } })

export const createFolder = async (place: UploadPlace, name: string, parentId: string | null): Promise<string> =>
  (await create(place, { type: 'folder', name, parentId: parentId ?? undefined })).id

/** Has a PDF or Word file read by the server, so its words can be searched. False when it has none it can read. */
async function sendDocument(place: UploadPlace, file: PickedFile, parentId: string | null): Promise<string | null> {
  const form = new FormData()
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob)
  // React Native percent-encodes the name above, so a space would show up as %20.
  form.append('name', file.name)
  form.append('scope', place.scope)
  if (parentId) form.append('parentId', parentId)
  const response = await appRequest('/api/v1/files/ingest-document', { workspaceId: place.workspaceId, method: 'POST', formData: form })
  if (!response.ok) return null
  return ((await response.json()) as { id?: string }).id ?? null
}

/** Sends one file and returns its id. Text is kept as text, so it can be edited here afterwards. */
export async function uploadFile(place: UploadPlace, file: PickedFile, parentId: string | null): Promise<string> {
  const type = getFileType(file.name)
  if ((isEditableType(file.name) || type === 'csv') && file.sizeBytes > 0 && file.sizeBytes <= REQUEST_BYTES)
    return (await create(place, { type: 'file', name: file.name, parentId: parentId ?? undefined, content: await new File(file.uri).text() })).id
  // A file in a folder the person picked can only be read by this app itself, so what sends it gets a copy.
  const copy = new File(Paths.cache, `upload-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`)
  new File(file.uri).copy(copy)
  try {
    const local = { ...file, uri: copy.uri }
    if (/\.(pdf|docx)$/i.test(file.name) && file.sizeBytes <= REQUEST_BYTES) {
      const id = await sendDocument(place, local, parentId)
      if (id) return id
    }
    const { uploadUrl, r2Key } = await appJson<{ uploadUrl: string; r2Key: string }>('/api/v1/files/upload-url', {
      workspaceId: place.workspaceId, method: 'POST', json: { name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes },
    })
    // Read from disk as it goes, so a long video never has to fit in memory.
    const sent = await uploadAsync(uploadUrl, copy.uri, { httpMethod: 'PUT', uploadType: FileSystemUploadType.BINARY_CONTENT, headers: { 'Content-Type': file.mimeType } })
    if (sent.status < 200 || sent.status >= 300) throw new Error('The upload did not go through.')
    return (await create(place, { type: 'file', name: file.name, parentId: parentId ?? undefined, r2Key, sizeBytes: file.sizeBytes })).id
  } finally {
    if (copy.exists) copy.delete()
  }
}
