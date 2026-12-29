import type { UIMessage } from 'ai'
import type { MentionItem } from '@/shared/knowledge/mention-types'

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

/**
 * What the person @-mentioned, as in a cloud thread's message box: the text keeps `@Name`, and this block, which the
 * transcript hides, tells the agent what each name is and how to open it with its Overlay tools.
 */
const MENTIONS_OPEN = '<overlay-mentions>'
const MENTIONS_CLOSE = '</overlay-mentions>'
const MAX_MENTIONS = 20

const MENTION_KIND: Record<MentionItem['type'], string> = {
  file: 'a file or note in Overlay Files; read it with your Files tools',
  skill: 'an Overlay skill; load it with load_skill',
  automation: 'an Overlay automation; see it with list_automations',
  connector: 'a connected app; use it through your app tools',
  mcp: 'an MCP server; use it through search_mcp_tools and call_mcp_tool',
  chat: 'an Overlay chat; read it with read_chat',
  person: 'a workspace member',
}

export function mentionsNote(mentions: readonly MentionItem[]): string {
  const seen = new Set<string>()
  const lines: string[] = []
  for (const mention of mentions) {
    const key = `${mention.type}:${mention.id}`
    if (seen.has(key) || !mention.id) continue
    seen.add(key)
    const kind = mention.type === 'person' && mention.principalType === 'agent'
      ? 'an Overlay agent; ask it with ask_agent'
      : MENTION_KIND[mention.type]
    lines.push(`- @${mention.name.replace(/[\r\n]+/g, ' ')}: ${kind} (id: ${mention.id})`)
    if (lines.length === MAX_MENTIONS) break
  }
  if (lines.length === 0) return ''
  return [MENTIONS_OPEN, 'The person mentioned these in their message.', ...lines, MENTIONS_CLOSE].join('\n')
}

/**
 * What the person replied to, as a cloud thread's agent is given it: a block after their words that the transcript
 * hides. It goes last, and never holds its own tags, so nothing quoted can end it early.
 */
const REPLY_OPEN = '<overlay-reply>'
const REPLY_CLOSE = '</overlay-reply>'

export function replyNote(quoted: string | undefined): string {
  const text = quoted?.replaceAll(REPLY_OPEN, '').replaceAll(REPLY_CLOSE, '').trim()
  return text ? [REPLY_OPEN, 'The person is replying to this earlier message in the thread:', text, REPLY_CLOSE].join('\n') : ''
}

/** `raw` without the last `open`…`close` block, and that block's lines. */
function takeBlock(raw: string, open: string, close: string): { rest: string; lines: string[] } {
  const start = raw.lastIndexOf(open)
  const end = start === -1 ? -1 : raw.indexOf(close, start)
  if (end === -1) return { rest: raw, lines: [] }
  return { rest: raw.slice(0, start) + raw.slice(end + close.length), lines: raw.slice(start + open.length, end).split('\n') }
}

/** The person's words, the names of the documents they attached, and their images. */
export function userMessageContent(message: UIMessage): { text: string; documents: Array<{ name: string; fileId?: string }>; images: Array<{ url: string; name: string }> } {
  const raw = message.parts.map((part) => part.type === 'text' ? part.text : '').join('\n')
  const said = takeBlock(raw, REPLY_OPEN, REPLY_CLOSE).rest
  const files = takeBlock(takeBlock(said, MENTIONS_OPEN, MENTIONS_CLOSE).rest, OPEN, CLOSE)
  const documents = files.lines
    .filter((line) => line.startsWith('- '))
    .map((line) => {
      const match = /^- (.*) \(Overlay Files id: ([^,)]+)(?:,[^)]*)?\)$/.exec(line)
      return match ? { name: match[1]!, fileId: match[2]!.trim() } : { name: line.slice(2) }
    })
  const text = files.rest.trim()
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
