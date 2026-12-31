import * as Clipboard from 'expo-clipboard'
import { createIdempotencyKey } from '@overlay/api-client'
import type { DocumentPickerAsset } from 'expo-document-picker'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import { BRING_MEMORIES_PROMPT, cutText, MEMORY_IMPORT_PART_CHARS, textFromJson, type MemoryImportSource } from '../../../src/shared/knowledge/memory-import'
import { memoryBatches, memoryFileKind, memoryImportProblem } from '../../../src/shared/knowledge/memory-list'
import { appJson } from './appApi'
import { api, mutateConvex, type Id } from './convexClient'

export type MemoryItem = FunctionReturnType<typeof api.knowledge.memoryBrowse.page>['page'][number]
export type MemoryImport = NonNullable<FunctionReturnType<typeof api.knowledge.memoryImports.recent>>[number]

const MAX_FILE_BYTES = 12 * 1024 * 1024

/** Sends text of any length to be split and sorted in the background, and answers with the id that names it. */
export async function addMemories(workspaceId: string, text: string, from?: MemoryImportSource): Promise<string> {
  const requestId = createIdempotencyKey()
  const parts = cutText(text, MEMORY_IMPORT_PART_CHARS)
  try {
    for (const [part, partText] of parts.entries()) {
      await mutateConvex(api.knowledge.memoryImports.add, { workspaceId, requestId, text: partText, from, part, last: part === parts.length - 1 })
    }
  } catch (error) {
    throw new Error(memoryImportProblem(error instanceof ConvexError ? error.data : null))
  }
  return requestId
}

export const undoImport = (importId: MemoryImport['importId']) => mutateConvex(api.knowledge.memoryImports.undo, { importId })
export const dismissImport = (importId: MemoryImport['importId']) => mutateConvex(api.knowledge.memoryImports.dismiss, { importId })

export const editMemory = (workspaceId: string, memoryId: string, content: string) =>
  mutateConvex(api.knowledge.memoryEdits.edit, { workspaceId, memoryId: memoryId as Id<'memories'>, content })

/** Deletes them and answers with the ones that are gone, for `restoreMemories`. */
export async function removeMemories(workspaceId: string, memoryIds: readonly string[]): Promise<string[]> {
  const gone: string[] = []
  for (const batch of memoryBatches(memoryIds as readonly Id<'memories'>[])) gone.push(...await mutateConvex(api.knowledge.memoryEdits.removeMany, { workspaceId, memoryIds: batch }))
  return gone
}

/** Answers with how many came back: a Free workspace may be full by now. */
export async function restoreMemories(workspaceId: string, memoryIds: readonly string[]): Promise<number> {
  let back = 0
  for (const batch of memoryBatches(memoryIds as readonly Id<'memories'>[])) back += await mutateConvex(api.knowledge.memoryEdits.restoreMany, { workspaceId, memoryIds: batch })
  return back
}

/** Lets everyone in the workspace see them. There is no way back. Throws when any of them could not be shared. */
export async function shareMemories(workspaceId: string, memoryIds: readonly string[]): Promise<void> {
  const done = await Promise.allSettled(memoryIds.map(memoryId => mutateConvex(api.knowledge.memories.moveToWorkspace, { workspaceId, memoryId: memoryId as Id<'memories'> })))
  if (done.some(result => result.status === 'rejected')) throw new Error('Not everything was shared. Try again.')
}

export const copyMemoryPrompt = () => Clipboard.setStringAsync(BRING_MEMORIES_PROMPT)

/** The text of a chosen file. PDF and Word files are read on the server and not stored. */
export async function readMemoryFile(file: DocumentPickerAsset): Promise<string> {
  const kind = memoryFileKind(file.name, file.mimeType)
  if ((file.size ?? 0) > MAX_FILE_BYTES) throw new Error(`${file.name} is over 12 MB.`)
  let text: string
  if (kind === 'server') {
    const formData = new FormData()
    formData.append('file', { uri: file.uri, name: file.name, type: file.mimeType ?? 'application/octet-stream' } as unknown as Blob)
    text = (await appJson<{ text: string }>('/api/v1/memory/file-text', { method: 'POST', formData, timeoutMs: 60_000 })).text
  } else {
    const raw = await (await fetch(file.uri)).text()
    text = kind === 'json' ? textFromJson(raw) : raw
  }
  if (!text.trim()) throw new Error(`${file.name} is empty.`)
  return text
}
