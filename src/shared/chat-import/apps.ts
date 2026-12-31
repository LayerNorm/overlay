import type { ComputerChatSource, ExportFileSource } from '@overlay/desktop-bridge/imported-chats'

/** What the person does in each app to get their export, and how long it takes. */
export const EXPORT_APPS: Record<ExportFileSource, { wait: string; open: string; url: string; steps: readonly string[] }> = {
  chatgpt: {
    wait: 'Takes up to 7 days', open: 'Open ChatGPT', url: 'https://chatgpt.com/#settings/DataControls',
    steps: [
      'In ChatGPT, open Settings → Data controls → Export data.',
      'Confirm. ChatGPT sends you a link, which can take up to 7 days.',
      'Download the file within 24 hours, then add it here.',
    ],
  },
  claude: {
    wait: 'Usually quick', open: 'Open Claude', url: 'https://claude.ai/settings/data-privacy-controls',
    steps: [
      'In Claude on the web or your computer, open Settings → Privacy → Export data.',
      'Claude emails you a link. It lasts 24 hours and may work only once.',
      'Download the file, then add it here.',
    ],
  },
  gemini: {
    wait: 'Takes hours to days', open: 'Open Google Takeout', url: 'https://takeout.google.com/takeout/custom/my_activity',
    steps: [
      'In Google Takeout, choose My Activity, then only Gemini Apps.',
      'Create the export. Google emails you a link that lasts 7 days.',
      'Download the file, then add it here.',
    ],
  },
}

/** Chats imported from this computer have ids like `codex:<id>`; the others are Convex ids. */
export function isComputerChatId(id: string): boolean {
  return /^(?:claude-code|codex):/.test(id)
}

export const COMPUTER_APPS: readonly ComputerChatSource[] = ['claude-code', 'codex']

export const plural = (count: number, word: string) => `${count.toLocaleString('en-US')} ${count === 1 ? word : `${word}s`}`

export function chatDay(at: number): string {
  if (!at) return ''
  const date = new Date(at)
  return date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  })
}

export function chatMonth(at: number): string {
  return at ? new Date(at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'No date'
}

export const folderBaseName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder

const DAY_MS = 86_400_000

export function requestedText(at: number, now: number): string {
  const days = Math.floor(now / DAY_MS) - Math.floor(at / DAY_MS)
  return days <= 0 ? 'Requested today.' : days === 1 ? 'Requested yesterday.' : `Requested ${days} days ago.`
}

/** How far back the picker offers chats from. */
export const CHAT_RANGES = [{ days: null, label: 'All time' }, { days: 365, label: 'Last year' }, { days: 90, label: 'Last 3 months' }] as const

/** The chats used in the last `days` whose title or folder has the words. */
export function chatsShown<Chat extends { title: string; updatedAt: number; folder?: string | null }>(
  chats: readonly Chat[], { words, days, now }: { words: string; days: number | null; now: number },
): Chat[] {
  const wanted = words.trim().toLowerCase()
  return chats.filter(chat => (days === null || now - chat.updatedAt <= days * DAY_MS)
    && (!wanted || `${chat.title} ${chat.folder ?? ''}`.toLowerCase().includes(wanted)))
}

type Version = { sourceId: string; updatedAt: number; messageCount: number }

/** Chats that aren't imported yet, or were used again since. */
export function chatsToOffer<Chat extends Version>(chats: readonly Chat[], known: readonly Version[]): Chat[] {
  const saved = new Map(known.map(chat => [chat.sourceId, chat]))
  return chats.filter(chat => {
    const old = saved.get(chat.sourceId)
    return !old || chat.updatedAt > old.updatedAt || (chat.updatedAt === old.updatedAt && chat.messageCount !== old.messageCount)
  })
}

export const NOTHING_NEW = 'Those chats are already imported. Nothing was added twice.'

export const pickerNote = (groupedByDay: boolean) =>
  `Only the chats you choose are copied to Overlay.${groupedByDay ? ' Google’s file doesn’t say where a chat ends, so these are grouped by day.' : ''}`

export function importErrorText(error: unknown): string {
  const text = error instanceof Error ? `${error.message} ${String((error as { data?: unknown }).data ?? '')}` : String(error)
  if (text.includes('storage_limit_exceeded')) return 'There isn’t enough storage left. Choose fewer chats, or free up some space.'
  if (error instanceof Error && !/ConvexError|Server Error|\[CONVEX/.test(error.message) && error.message) return error.message
  return 'Couldn’t import those chats. Try again.'
}
