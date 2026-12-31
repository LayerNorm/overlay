import type { ChatToolRequestId } from '../../../../src/shared/chat/tool-requests'
import type { PhotoSource } from '../../lib/shrinkPhoto'
import type { ChatMentionItem } from '../../services/chatTypes'
import type { ComposerReplyContext, PendingDocument } from './Composer'

/** A photo in the box. The original stays, so adding more can make this one smaller. */
export type PendingPhoto = { id: string; source: PhotoSource; dataUrl: string }

/** Everything one message says and carries. */
export type ChatDraft = {
  text: string
  photos: PendingPhoto[]
  documents: PendingDocument[]
  mentions: ChatMentionItem[]
  reply: ComposerReplyContext | null
  requestMode: 'chat' | 'automate'
  toolIds: ChatToolRequestId[]
  generationKind: 'image' | 'video' | null
}

export function hasContent(draft: ChatDraft): boolean {
  return Boolean(draft.text.trim() || draft.photos.length || draft.documents.some((document) => document.status === 'ready'))
}

/** What to call a message in a list of them. */
export function draftLabel(draft: ChatDraft): string {
  return draft.text.trim().replace(/\s+/g, ' ')
    || draft.documents.map((document) => document.name).join(', ')
    || (draft.photos.length === 1 ? 'Photo' : `${draft.photos.length} photos`)
}

export function peopleIn(mentions: readonly ChatMentionItem[]): ChatMentionItem[] {
  return mentions.filter((mention) => mention.type === 'person')
}

/** "Maya", "Maya and Leo" or "Maya, Leo and Sam". */
export function namesOf(people: readonly ChatMentionItem[]): string {
  const names = people.map((person) => person.name)
  return names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
