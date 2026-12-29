import { CircleCheck, Folder, SlidersHorizontal, UserRound, type LucideIcon } from 'lucide-react'
import type { MemoryTopic } from '@/shared/knowledge/memory-import'

export const MEMORY_TOPICS: Record<MemoryTopic, { label: string; one: string; icon: LucideIcon }> = {
  fact: { label: 'About you', one: 'About you', icon: UserRound },
  preference: { label: 'Preferences', one: 'Preference', icon: SlidersHorizontal },
  project: { label: 'Projects', one: 'Project', icon: Folder },
  decision: { label: 'Decisions', one: 'Decision', icon: CircleCheck },
}
export const MEMORY_TOPIC_IDS = Object.keys(MEMORY_TOPICS) as MemoryTopic[]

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
