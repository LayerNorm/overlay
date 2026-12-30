import type { ThreadActivity } from '@/shared/agents/thread-activity'

export type LocalThreadActivityList = { threads: readonly { id: string; agentId: string }[] | null; running: readonly string[]; unread?: Readonly<Record<string, number>> }

/** Combine statuses in the page, even while cloud activity is loading. Private IDs stay on this computer. */
export function withLocalActivity(
  activity: Record<string, ThreadActivity[]>,
  local: LocalThreadActivityList,
) {
  const unread = local.unread ?? {}
  if (!local.threads || (!local.running.length && !Object.keys(unread).length)) return activity
  const running = new Set(local.running)
  const merged = { ...activity }
  for (const { id, agentId } of local.threads) {
    const status = running.has(id) ? 'working' : id in unread ? 'ready' : null
    if (!status) continue
    merged[agentId] = [...(merged[agentId] ?? []), { conversationId: id, status }]
  }
  return merged
}
