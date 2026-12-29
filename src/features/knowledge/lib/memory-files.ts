import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { textFromJson } from '@/shared/knowledge/memory-import'

const TEXT = /\.(txt|text|md|markdown|csv|tsv|html?|rtf|yaml|yml)$/i
/** What the file picker offers. */
export const MEMORY_FILE_TYPES = '.txt,.md,.markdown,.csv,.tsv,.json,.html,.yaml,.yml,.pdf,.docx'

/** The text of a file the person adds. PDF and Word files are read on the server and not stored; the rest never leave the page. */
export async function readMemoryFile(file: File): Promise<string> {
  const name = file.name
  let text: string
  if (/\.(pdf|docx)$/i.test(name)) {
    const body = new FormData()
    body.set('file', file)
    const response = await overlayAppClient.memory.readFileResponse(body)
    if (response.status === 413) throw new Error(`${name} is over 12 MB.`)
    if (!response.ok) throw new Error(`I couldn’t find any text in ${name}.`)
    text = ((await response.json()) as { text: string }).text
  } else if (/\.json$/i.test(name)) text = textFromJson(await file.text())
  else if (TEXT.test(name) || file.type.startsWith('text/')) text = await file.text()
  else if (/\.zip$/i.test(name)) throw new Error('That looks like a chat export. Add it in Settings → Import.')
  else throw new Error(`I can’t read ${name}. Use text, Markdown, PDF, Word or JSON.`)
  if (!text.trim()) throw new Error(`${name} is empty.`)
  return text
}
