import { includedItemsForMessage } from '../../../src/shared/agents/included-items'

/** A photo or file waiting in the composer. */
export type Attachment = {
  id: string
  kind: 'photo' | 'file'
  name: string
  /** What the composer shows: the picked file on this phone. */
  uri: string
  mimeType: string
  status: 'uploading' | 'ready' | 'failed'
  /** The photo as it is sent. */
  dataUrl?: string
  /** The saved files; a long document is saved as several. */
  fileIds?: string[]
}

/** The message a new one answers. */
export type ReplyTarget = { turnId: string; snippet: string; author?: string }

export type OutgoingMessage = {
  content: string
  parts?: Array<Record<string, unknown>>
  attachmentNames?: string[]
  includedItems?: ReturnType<typeof includedItemsForMessage>
  replyToTurnId?: string
  replySnippet?: string
}

/** What a message sends, the same shape web sends: text, then photos as parts and files by name and id. */
export function outgoingMessage(draft: string, attachments: readonly Attachment[] = [], reply?: ReplyTarget | null): OutgoingMessage {
  const text = draft.trim()
  const photos = attachments.filter((item) => item.status === 'ready' && item.dataUrl)
  const files = attachments.filter((item) => item.status === 'ready' && item.fileIds?.length)
  const marker = files.length ? `[Indexed documents: ${files.map((file) => file.name).join(', ')}]` : ''
  return {
    content: [text, marker].filter(Boolean).join('\n\n'),
    ...(photos.length ? {
      parts: [
        ...(text ? [{ type: 'text', text }] : []),
        ...photos.map((photo) => ({ type: 'file', url: photo.dataUrl, mediaType: photo.mimeType, fileName: photo.name })),
      ],
    } : {}),
    ...(files.length ? {
      attachmentNames: files.map((file) => file.name),
      includedItems: includedItemsForMessage(files.map((file) => ({ name: file.name, fileIds: file.fileIds ?? [] })), []),
    } : {}),
    ...(reply ? { replyToTurnId: reply.turnId, replySnippet: reply.snippet } : {}),
  }
}
