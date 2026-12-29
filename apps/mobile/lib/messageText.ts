import { splitUserDisplayText } from '@overlay/chat-core'
import { plainAssignmentText } from '@overlay/chat-core/assignment-text'
import { agentMessageProjection } from './agentThread'
import type { RoomMessageRecord } from './roomMessages'

/** A message's own words, for copying, sharing and quoting: no attachment notes, tools or reasoning. */
export function messageText(message: RoomMessageRecord): string {
  if (message.authorKind === 'human' || message.authorKind === 'system') return personText(message.content)
  const text = agentMessageProjection(message).blocks
    .flatMap((block) => (block.kind === 'text' && block.text.trim() ? [block.text.trim()] : []))
  return text.join('\n\n') || message.content.trim()
}

/** The note the server saves for attachments, as `summarizeAttachmentParts` writes it: always last, and never words a person typed in passing. */
const ATTACHMENT_NOTE = /\s*\[Attached (?:documents|\d+ (?:image|video|file)s?(?:, \d+ (?:image|video|file)s?)*(?:: .*)?)\]\s*$/

export function withoutAttachmentNote(content: string): string {
  return content.replace(ATTACHMENT_NOTE, '')
}

/** What a person typed, without the note the server adds for attachments. */
export function personText(content: string): string {
  return plainAssignmentText(splitUserDisplayText(withoutAttachmentNote(content)).bodyText.trim())
}

export function attachedFileNames(content: string): string[] {
  return splitUserDisplayText(content).docNames
}
