import type { UIMessage } from 'ai'

/**
 * Documents attached in a thread on this computer are uploaded to Overlay Files, as a cloud thread's are, and the
 * message names them so the agent can read them with its Files tools. The note is a block of its own at the end of the
 * message, which the transcript shows as file chips instead of text.
 */
const OPEN = '<overlay-files>'
const CLOSE = '</overlay-files>'

export function filesNote(documents: ReadonlyArray<{ name: string; fileIds: readonly string[] }>): string {
  if (documents.length === 0) return ''
  const lines = documents.map((document) => `- ${document.name.replace(/[\r\n]+/g, ' ')} (Overlay Files id: ${document.fileIds.join(', ')})`)
  return [OPEN, 'Attached in Overlay Files. Read them with your Files tools.', ...lines, CLOSE].join('\n')
}

/** The person's words, the names of the documents they attached, and their images. */
export function userMessageContent(message: UIMessage): { text: string; documents: string[]; images: Array<{ url: string; name: string }> } {
  const raw = message.parts.map((part) => part.type === 'text' ? part.text : '').join('\n')
  const start = raw.lastIndexOf(OPEN)
  const end = start === -1 ? -1 : raw.indexOf(CLOSE, start)
  const documents = end === -1 ? [] : raw.slice(start + OPEN.length, end).split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).replace(/ \(Overlay Files id: [^)]*\)$/, ''))
  const text = (end === -1 ? raw : raw.slice(0, start) + raw.slice(end + CLOSE.length)).trim()
  const images = message.parts.flatMap((part) => part.type === 'file' && part.mediaType.startsWith('image/') && part.url
    ? [{ url: part.url, name: part.filename ?? 'Image' }]
    : [])
  return { text, documents, images }
}

/** The images of a message, for `localThreads.send`. */
export function messageFiles(message: UIMessage): Array<{ name: string; mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; url: string }> {
  return message.parts.flatMap((part) => {
    if (part.type !== 'file' || !part.url.startsWith('data:image/')) return []
    const mediaType = part.mediaType
    if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/gif' && mediaType !== 'image/webp') return []
    return [{ name: part.filename ?? 'Image', mediaType, url: part.url }]
  })
}
