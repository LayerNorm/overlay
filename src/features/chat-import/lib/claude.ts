import { importedChat, importedTime, type ImportedChat, type ImportedMessage } from '@overlay/desktop-bridge/imported-chats'
import { list, record, records, string } from './values'

/** Claude's `conversations.json`: each chat has its messages in order, each made of text and tool blocks. */
export function isClaudeChat(value: unknown): boolean {
  return Array.isArray(record(value)?.chat_messages)
}

function toolWords(name: string): string {
  if (/web_search/.test(name)) return 'Searched the web'
  if (/web_fetch/.test(name)) return 'Read a web page'
  if (/^artifacts?$/.test(name)) return 'Made an artifact'
  if (/^(repl|analysis|bash)/.test(name)) return 'Ran code'
  return `Used ${name}`
}

/** With edited messages the export holds every branch; the one ending in the newest message is the one last seen. */
function lastBranch(messages: Record<string, unknown>[]): Record<string, unknown>[] {
  const byId = new Map(messages.flatMap(message => string(message.uuid) ? [[string(message.uuid), message] as const] : []))
  const linked = messages.filter(message => byId.has(string(message.parent_message_uuid)))
  // Older exports have no links: the order they are written in is the chat.
  if (linked.length === 0) return messages
  let newest = messages[0]
  for (const message of messages) {
    if ((importedTime(message.created_at) ?? 0) >= (importedTime(newest?.created_at) ?? 0)) newest = message
  }
  const branch: Record<string, unknown>[] = []
  const seen = new Set<unknown>()
  for (let at: Record<string, unknown> | undefined = newest; at && !seen.has(at); at = byId.get(string(at.parent_message_uuid))) {
    seen.add(at)
    branch.unshift(at)
  }
  return branch
}

function read(message: Record<string, unknown>): ImportedMessage[] {
  const sender = string(message.sender)
  if (sender !== 'human' && sender !== 'assistant') return []
  const role = sender === 'human' ? 'user' : 'assistant'
  const at = importedTime(message.created_at)
  const blocks = records(message.content)
  const messages: ImportedMessage[] = []
  for (const block of blocks) {
    if (block.type === 'text' && string(block.text).trim()) messages.push({ role, text: string(block.text), at })
    else if (block.type === 'tool_use' && role === 'assistant') {
      // An artifact's text is only in the call that made it.
      const input = record(block.input), content = string(input?.content)
      const artifact = /^artifacts?$/.test(string(block.name)) && content
        ? [string(input?.title), content].filter(Boolean).join('\n\n') : ''
      messages.push({ role, text: artifact, at, actions: [toolWords(string(block.name) || 'a tool')] })
    }
  }
  if (messages.length === 0) messages.push({ role, text: string(message.text), at })
  const files = [...list(message.attachments), ...list(message.files)]
    .flatMap(file => string(record(file)?.file_name) || [])
  if (files.length) messages[0] = { ...messages[0]!, files: [...new Set(files)] }
  return messages
}

export function readClaudeChat(value: unknown): ImportedChat | null {
  const chat = record(value), sourceId = string(chat?.uuid)
  if (!chat || !sourceId) return null
  return importedChat({
    source: 'claude', sourceId, title: chat.name, createdAt: importedTime(chat.created_at), updatedAt: importedTime(chat.updated_at),
    messages: lastBranch(records(chat.chat_messages)).flatMap(read),
  })
}
