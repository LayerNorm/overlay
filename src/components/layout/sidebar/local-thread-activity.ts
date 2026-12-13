import type { ThreadActivity } from '@/shared/agents/thread-activity'

export type LocalThreadActivityList = { threads: readonly { id: string; agentId: string }[] | null; running: readonly string[] }

/** Combine statuses in the page, even while cloud activity is loading. Private IDs stay on this computer. */
export function withLocalActivity(
  activity: Record<string, ThreadActivity[]>,
  local: LocalThreadActivityList,
) {
  if (!local.threads || !local.running.length) return activity
  const running = new Set(local.running)
  const merged = { ...activity }
  for (const { id, agentId } of local.threads) {
    if (!running.has(id)) continue
    merged[agentId] = [...(merged[agentId] ?? []), { conversationId: id, status: 'working' }]
  }
  return merged
}
