import { editorHtmlToNoteMarkdown } from '@overlay/app-core/note-markdown'
import { tidyImportedMessages, type ImportedChat } from '@overlay/desktop-bridge/imported-chats'

/**
 * Gemini's replies are saved as HTML; this turns them into Markdown. It runs on the page, one chosen chat at a time,
 * because the converter reads HTML entities through `document`, which a worker doesn't have.
 */
export function withPlainReplies(chat: ImportedChat): ImportedChat {
  if (chat.source !== 'gemini') return chat
  return {
    ...chat,
    messages: tidyImportedMessages(chat.messages.map(message => message.role === 'assistant'
      ? { ...message, text: editorHtmlToNoteMarkdown(message.text) } : message)),
  }
}
