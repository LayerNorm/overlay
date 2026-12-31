import type { MemoryTopic } from './memory-import'

/** How memories are named, grouped and described, on the web and the phone (internal/develop/memories.md). */

export const MEMORY_TOPIC_LABELS: Record<MemoryTopic, { label: string; one: string }> = {
  fact: { label: 'About you', one: 'About you' },
  preference: { label: 'Preferences', one: 'Preference' },
  project: { label: 'Projects', one: 'Project' },
  decision: { label: 'Decisions', one: 'Decision' },
}
export const MEMORY_TOPIC_IDS = Object.keys(MEMORY_TOPIC_LABELS) as MemoryTopic[]

/** The assistants whose memories a person can bring over. */
export const MEMORY_APPS = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/new' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
] as const
export type MemoryApp = (typeof MEMORY_APPS)[number]['id']

export const memoryCount = (count: number) => `${count.toLocaleString('en-US')} ${count === 1 ? 'memory' : 'memories'}`

const DAY_MS = 86_400_000
const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/** The heading a memory is listed under. */
export function memoryDay(at: number, now: number): 'Today' | 'Yesterday' | 'Last week' | 'Earlier' {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 8 ? 'Last week' : 'Earlier'
}

/** When it was saved, as said in its details: "Today at 3:39 PM", "Monday" or "December 9". */
export function memoryTime(at: number, now: number): string {
  const date = new Date(at), day = memoryDay(at, now)
  if (day === 'Today' || day === 'Yesterday') return `${day} at ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
  if (now - at < 6 * DAY_MS) return date.toLocaleDateString('en-US', { weekday: 'long' })
  return date.toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  })
}

/** Memories under the day they were saved. Search shows the best matches first, so days would jump around. */
export function groupMemoriesByDay<Row extends { createdAt: number }>(rows: readonly Row[], now: number, searching: boolean): { title: string | null; rows: Row[] }[] {
  const groups: { title: string | null; rows: Row[] }[] = []
  for (const memory of rows) {
    const title = searching ? null : memoryDay(memory.createdAt, now)
    const last = groups.at(-1)
    if (last && last.title === title) last.rows.push(memory)
    else groups.push({ title, rows: [memory] })
  }
  return groups
}

type DescribedMemory = {
  topic: MemoryTopic; createdAt: number; mine: boolean; isPrivate: boolean; ownerName: string
  source?: string; importedFrom: string | null; chatTitle: string | null
}

export function memorySource(memory: DescribedMemory): string | null {
  const app = MEMORY_APPS.find(({ id }) => id === memory.importedFrom)
  if (app) return `From ${app.name}`
  if (memory.importedFrom === 'file') return 'From a file'
  if (memory.chatTitle) return `From “${memory.chatTitle}”`
  if (!memory.mine) return null
  return memory.source === 'chat' ? 'From a chat' : memory.source === 'note' ? 'From a note' : 'Added by you'
}

export function memoryDetails(memory: DescribedMemory, workspaceName: string, now: number): string {
  return [
    MEMORY_TOPIC_LABELS[memory.topic].one, memorySource(memory), memoryTime(memory.createdAt, now),
    !memory.mine ? `Saved by ${memory.ownerName}` : memory.isPrivate ? 'Only you can see it' : `Everyone in ${workspaceName} can see it`,
  ].filter(Boolean).join(' · ')
}

/** What one delete or restore call takes (convex/knowledge/memoryEdits.ts). */
const AT_ONCE = 200
export const memoryBatches = <T,>(ids: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(ids.length / AT_ONCE) }, (_, index) => ids.slice(index * AT_ONCE, (index + 1) * AT_ONCE))

type ImportProgress = { state: string; added: number; skipped: number; pieces: number; resumeAt: number | null }

/** How an import is going, in a title and one line. */
export function memoryImportStatus(row: ImportProgress, now: number): { title: string; detail: string | null } {
  const soFar = row.added ? `Added ${memoryCount(row.added)} so far` : 'Reading what you added'
  if (row.state === 'waiting') {
    const minutes = Math.max(1, Math.ceil(((row.resumeAt ?? now) - now) / 60_000))
    return { title: soFar, detail: `That’s a lot at once. The rest continues by itself in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.` }
  }
  if (row.state === 'full') return { title: row.added ? `Added ${memoryCount(row.added)}` : 'Your memory is full', detail: 'Free holds 500 memories. Upgrade and I’ll add the rest.' }
  if (row.state !== 'done') return { title: soFar, detail: 'You can leave this page. It keeps going.' }
  return {
    title: row.added ? `Added ${memoryCount(row.added)}` : row.skipped ? 'You already had all of it' : 'There was nothing to remember in that',
    detail: row.added && row.skipped ? `Skipped ${row.skipped.toLocaleString('en-US')} you already had.` : null,
  }
}

/** A sentence or two: its result is a short message, not a card. */
export const isSmallImport = (row: ImportProgress) => row.state === 'done' && row.pieces <= 1 && row.added <= 3

/** What that short message says. */
export function smallImportMessage({ added, skipped }: { added: number; skipped: number }): string {
  if (!added) return skipped ? 'I already know that.' : 'I didn’t find anything to remember in that.'
  return added === 1 ? 'I’ll remember that.' : `Added ${memoryCount(added)}.`
}

/** What to say when text could not be handed over, by the server's own code. */
export function memoryImportProblem(code: unknown): string {
  return code === 'NOTHING_TO_ADD' ? 'There’s no text in that.'
    : code === 'TOO_MUCH_WAITING' ? 'You already have a lot waiting to be added. Try again when it’s done.'
      : 'Couldn’t save that. Try again.'
}

const TEXT = /\.(txt|text|md|markdown|csv|tsv|html?|rtf|yaml|yml)$/i

/** How a file's text is read: by the server, as JSON or as plain text. Throws what to tell the person when it can't be. */
export function memoryFileKind(name: string, type = ''): 'server' | 'json' | 'text' {
  if (/\.(pdf|docx)$/i.test(name)) return 'server'
  if (/\.json$/i.test(name)) return 'json'
  if (TEXT.test(name) || type.startsWith('text/')) return 'text'
  if (/\.zip$/i.test(name)) throw new Error('That looks like a chat export. Add it in Settings → Import on the web.')
  throw new Error(`I can’t read ${name}. Use text, Markdown, PDF, Word or JSON.`)
}
