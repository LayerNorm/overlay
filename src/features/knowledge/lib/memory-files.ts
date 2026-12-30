import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { textFromJson } from '@/shared/knowledge/memory-import'
import { memoryFileKind } from '@/shared/knowledge/memory-list'

/** What the file picker offers. */
export const MEMORY_FILE_TYPES = '.txt,.md,.markdown,.csv,.tsv,.json,.html,.yaml,.yml,.pdf,.docx'

/** The text of a file the person adds. PDF and Word files are read on the server and not stored; the rest never leave the page. */
export async function readMemoryFile(file: File): Promise<string> {
  const name = file.name
  const kind = memoryFileKind(name, file.type)
  let text: string
  if (kind === 'server') {
    const body = new FormData()
    body.set('file', file)
    const response = await overlayAppClient.memory.readFileResponse(body)
    if (response.status === 413) throw new Error(`${name} is over 12 MB.`)
    if (!response.ok) throw new Error(`I couldn’t find any text in ${name}.`)
    text = ((await response.json()) as { text: string }).text
  } else text = kind === 'json' ? textFromJson(await file.text()) : await file.text()
  if (!text.trim()) throw new Error(`${name} is empty.`)
  return text
}
