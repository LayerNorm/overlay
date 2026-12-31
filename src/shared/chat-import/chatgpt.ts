import { importedChat, importedTime, type ImportedChat, type ImportedMessage } from '@overlay/desktop-bridge/imported-chats'
import { list, record, string } from './values'

/**
 * ChatGPT's `conversations.json`: each chat is a tree, because editing a message starts a new branch. Only the branch
 * the person last saw is imported, found by walking up from `current_node`.
 */
export function isChatGptChat(value: unknown): boolean {
  return record(record(value)?.mapping) !== null
}

const TOOL_WORDS: Array<[RegExp, string]> = [
  [/^python|^code/, 'Ran code'],
  [/^(web|browser|search|bing)/, 'Searched the web'],
  [/^(dalle|image_gen|t2uay3k)/, 'Made an image'],
  [/^bio/, 'Saved a memory'],
  [/^canmore/, 'Edited a canvas'],
  [/^(file_search|myfiles)/, 'Searched files'],
]

function toolWords(name: string): string {
  return TOOL_WORDS.find(([pattern]) => pattern.test(name))?.[1] ?? `Used ${name.split('.')[0]}`
}

/** Citation marks are written with private characters and mean nothing outside ChatGPT. */
function plain(value: string): string {
  return value.replace(/\uE200[^\uE201]*\uE201/g, '').replace(/[\uE000-\uF8FF]/g, '').replace(/【[^】]*†[^】]*】/g, '')
}

/** A canvas is only in the call that made it, so its text is worth keeping. */
function canvasText(source: string): string {
  try {
    const canvas = record(JSON.parse(source))
    const content = string(canvas?.content)
    return content ? [string(canvas?.name), content].filter(Boolean).join('\n\n') : ''
  } catch {
    return ''
  }
}

function message(value: Record<string, unknown>): ImportedMessage | null {
  const author = record(value.author), content = record(value.content), metadata = record(value.metadata)
  const role = string(author?.role), type = string(content?.content_type)
  if ((role !== 'user' && role !== 'assistant') || !content || metadata?.is_visually_hidden_from_conversation === true) return null
  const at = importedTime(value.create_time)
  const parts = list(content.parts)
  const recipient = string(value.recipient) || 'all'
  if (role === 'assistant' && recipient !== 'all') {
    const source = string(content.text) || parts.filter(part => typeof part === 'string').join('\n')
    return { role, text: recipient.startsWith('canmore.create') ? canvasText(source) : '', at, actions: [toolWords(recipient)] }
  }
  if (type !== 'text' && type !== 'multimodal_text' && type !== 'code') return null
  const words: string[] = [], files: string[] = []
  if (type === 'code' && string(content.text)) words.push(string(content.text))
  for (const part of parts) {
    if (typeof part === 'string') words.push(part)
    // Something spoken: the words are beside the sound.
    else if (string(record(part)?.text)) words.push(string(record(part)?.text))
  }
  for (const attachment of list(metadata?.attachments)) {
    const name = string(record(attachment)?.name)
    if (name) files.push(name)
  }
  return { role, text: plain(words.join('\n')), at, ...(files.length ? { files } : {}) }
}

export function readChatGptChat(value: unknown): ImportedChat | null {
  const chat = record(value), mapping = record(chat?.mapping)
  const sourceId = string(chat?.conversation_id) || string(chat?.id)
  if (!chat || !mapping || !sourceId) return null
  let node = string(chat.current_node)
  if (!record(mapping[node])) {
    // Without the last node, the newest message that nothing follows is the end of the chat.
    node = Object.entries(mapping).filter(([, item]) => list(record(item)?.children).length === 0)
      .sort(([, a], [, b]) => (importedTime(record(record(b)?.message)?.create_time) ?? 0) - (importedTime(record(record(a)?.message)?.create_time) ?? 0))[0]?.[0] ?? ''
  }
  const messages: ImportedMessage[] = []
  const seen = new Set<string>()
  while (node && !seen.has(node)) {
    seen.add(node)
    const item = record(mapping[node])
    const said = record(item?.message)
    const read = said ? message(said) : null
    if (read) messages.push(read)
    node = string(item?.parent)
  }
  return importedChat({
    source: 'chatgpt', sourceId, title: chat.title, createdAt: importedTime(chat.create_time),
    updatedAt: importedTime(chat.update_time), messages: messages.reverse(),
  })
}
