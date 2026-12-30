import { importedChat, importedTime, type ImportedChat, type ImportedMessage } from '@overlay/desktop-bridge/imported-chats'
import { list, record, string } from './values'

/**
 * Google Takeout's Gemini activity, as `MyActivity.json` or `MyActivity.html`. It is a list of prompts and replies, newest
 * first, not a list of chats. When an entry links to its chat, entries are grouped by it; otherwise by day. Replies stay
 * HTML here: the converter needs a page, so `withPlainReplies` runs after a chat leaves the worker.
 */
type Entry = { prompt: string; reply: string; at: number | null; day: string; chatId: string }

/** Splits the HTML file: each entry starts with one of these. */
export const GEMINI_HTML_MARK = '<div class="outer-cell'

function chatIdFrom(url: string): string {
  return /gemini\.google\.com\/app\/([\w-]{6,})/.exec(url)?.[1] ?? ''
}

function dayOf(at: number | null): string {
  return at === null ? '' : new Date(at).toISOString().slice(0, 10)
}

const PROMPTED = /^\s*Prompted\s+/

export function isGeminiEntry(value: unknown): boolean {
  const entry = record(value)
  return Boolean(entry && string(entry.time) && string(entry.title)
    && [string(entry.header), ...list(entry.products).map(string)].some(name => /gemini|bard/i.test(name)))
}

export function readGeminiEntry(value: unknown): Entry | null {
  const entry = record(value)
  if (!entry || !isGeminiEntry(value)) return null
  const reply = list(entry.safeHtmlItem).map(item => string(record(item)?.html)).filter(Boolean).join('\n')
  const at = importedTime(entry.time), title = string(entry.title)
  // Other activity, such as opening an extension or giving feedback, has no reply and isn't a prompt.
  if (!reply && !PROMPTED.test(title)) return null
  return { prompt: title.replace(PROMPTED, '').trim(), reply: reply.trim(), at, day: dayOf(at), chatId: chatIdFrom(string(entry.titleUrl)) }
}

/** Time zone names such as "CET" aren't understood everywhere, so the date is read without one if need be. */
function htmlTime(value: string): number | null {
  const date = value.replace(/[\u202f\u00a0]/g, ' ').trim()
  return importedTime(date) ?? importedTime(date.replace(/\s+(?:[A-Z]{2,5}|GMT[+-][\d:]+)$/, ''))
}

/** The text between tags. Nothing that starts a tag is left, even in broken HTML. */
function withoutTags(html: string): string {
  return html.split('<').map((part, index) => index ? part.slice(part.indexOf('>') + 1) : part).join('')
}

function unescapeHtml(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', emsp: ' ' }
  return withoutTags(value.replace(/<br\s*\/?>/gi, '\n'))
    .replace(/&(#x?[\da-f]+|\w+);/gi, (whole, name: string) => {
      if (name[0] !== '#') return named[name.toLowerCase()] ?? whole
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
}

const DATE_LINE = /<br\s*\/?>\s*([^<]{8,60}\d{1,2}:\d{2}[^<]{0,30})\s*(?:<br\s*\/?>|$)/i

export function readGeminiHtmlEntry(section: string): Entry | null {
  if (!/gemini|bard/i.test(section)) return null
  const cell = /<div class="content-cell[^"]*body-1"[^>]*>([\s\S]*?)<\/div>\s*<div class="content-cell/.exec(section)?.[1]
  if (!cell) return null
  const date = DATE_LINE.exec(cell)
  if (!date) return null
  const title = unescapeHtml(cell.slice(0, date.index)), reply = cell.slice(date.index + date[0].length)
  if (!reply.trim() && !PROMPTED.test(title)) return null
  const at = htmlTime(unescapeHtml(date[1]!))
  return { prompt: title.replace(PROMPTED, '').trim(), reply: reply.trim(), at, day: dayOf(at), chatId: chatIdFrom(cell) }
}

export function geminiChats(entries: readonly Entry[]): { chats: ImportedChat[]; groupedByDay: boolean } {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    const key = entry.chatId || (entry.day ? `day:${entry.day}` : 'day:unknown')
    groups.set(key, [...groups.get(key) ?? [], entry])
  }
  const chats = [...groups].flatMap(([sourceId, group]) => {
    const ordered = group.every(entry => entry.at !== null) ? [...group].sort((a, b) => a.at! - b.at!) : [...group].reverse()
    const messages = ordered.flatMap((entry): ImportedMessage[] => [
      { role: 'user', text: entry.prompt, at: entry.at }, { role: 'assistant', text: entry.reply, at: entry.at },
    ])
    return importedChat({ source: 'gemini', sourceId, title: null, messages }) ?? []
  })
  return { chats, groupedByDay: [...groups.keys()].some(key => key.startsWith('day:')) }
}
