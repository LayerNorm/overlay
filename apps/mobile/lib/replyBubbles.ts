/**
 * How an agent's text becomes chat bubbles: short paragraphs are bubbles of
 * their own, like texting; from the first heading, list, table or code block,
 * or once the reply gets long, the rest is a single wide bubble, so it reads
 * as one document. Each bubble depends only on what came before it, so bubbles
 * never merge or jump while a reply is written.
 */
export type ReplyBubble = { text: string; wide: boolean }

const MAX_SHORT_PARAGRAPHS = 4
const MAX_SHORT_LENGTH = 600
const STRUCTURE = /^\s{0,3}(#{1,6}\s|[-*+]\s|\d{1,3}[.)]\s|>|\||```|~~~|(?:[-*_]\s*){3,}$)/m
const DISPLAY_MATH = /\$\$|\\\[/

export function replyBubbles(text: string): ReplyBubble[] {
  const bubbles: ReplyBubble[] = []
  let rest = text.trim()
  let length = 0
  while (rest) {
    const gap = /\n[ \t]*\n+/.exec(rest)
    const paragraph = (gap ? rest.slice(0, gap.index) : rest).trim()
    length += paragraph.length
    if (bubbles.length >= MAX_SHORT_PARAGRAPHS || length > MAX_SHORT_LENGTH || STRUCTURE.test(paragraph) || DISPLAY_MATH.test(paragraph)) {
      return [...bubbles, { text: rest, wide: true }]
    }
    bubbles.push({ text: paragraph, wide: false })
    rest = gap ? rest.slice(gap.index).trim() : ''
  }
  return bubbles
}

/** "Today 9:14 AM", "Yesterday 5:02 PM", "Monday 3:12 PM" or "Dec 3, 9:14 AM": the quiet line between stretches of a chat. */
export function chatTimeLabel(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp)
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const days = calendarDaysBetween(timestamp, now)
  if (days <= 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  if (days < 7) return `${date.toLocaleDateString([], { weekday: 'long' })} ${time}`
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })}, ${time}`
}

/** The time on a list row: "9:14 AM" today, then "Yesterday", the weekday, and the date. */
export function listTimeLabel(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp)
  const days = calendarDaysBetween(timestamp, now)
  if (days <= 0) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Yesterday'
  if (days < 7) return date.toLocaleDateString([], { weekday: 'long' })
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

function calendarDaysBetween(from: number, to: number): number {
  const start = new Date(from)
  const end = new Date(to)
  return Math.round(
    (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86_400_000,
  )
}

/** A new time line shows after this long without a message, and when the day changes. */
const TIME_GAP_MS = 60 * 60_000

export function startsNewStretch(previous: number | undefined, current: number): boolean {
  return previous === undefined || current - previous > TIME_GAP_MS || calendarDaysBetween(previous, current) > 0
}
