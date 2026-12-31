import { CircleCheck, Folder, SlidersHorizontal, UserRound, type LucideIcon } from 'lucide-react'
import type { MemoryTopic } from '@/shared/knowledge/memory-import'

export const MEMORY_TOPIC_ICONS: Record<MemoryTopic, LucideIcon> = {
  fact: UserRound, preference: SlidersHorizontal, project: Folder, decision: CircleCheck,
}
