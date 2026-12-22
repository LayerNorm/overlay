export type ThreadActivityStatus = 'idle' | 'working' | 'needs_input' | 'ready' | 'completed' | 'failed' | 'cancelled'

export type ThreadActivity = { conversationId: string; status: ThreadActivityStatus }

export function hasThreadActivity(status: ThreadActivityStatus): boolean {
  return status === 'working' || status === 'needs_input' || status === 'ready' || status === 'failed'
}

export function resolveThreadActivity(
  run: { status: string; completedAt?: number; updatedAt: number } | null,
  participant: { lastReadAt?: number; markedUnreadAt?: number } | null,
): ThreadActivityStatus {
  if (!run) return 'idle'
  switch (run.status) {
    case 'waiting_for_input':
    case 'waiting_for_approval':
    case 'waiting_for_resources':
    case 'waiting_for_authorization': return 'needs_input'
    case 'queued':
    case 'publication_pending':
    case 'running':
    case 'waiting_for_children': return 'working'
    // A finished run stays active until someone opens the thread after it ended (or marks it unread). Once reviewed,
    // a failed or cancelled run settles like a completed one: no icon, no count.
    case 'completed': return unreviewed(run, participant) ? 'ready' : 'completed'
    case 'failed': return unreviewed(run, participant) ? 'failed' : 'completed'
    case 'cancelled': return unreviewed(run, participant) ? 'cancelled' : 'completed'
    default: return 'idle'
  }
}

/**
 * A personal chat's status. Chats track reading by message rather than by
 * time, so a finished run stays unreviewed exactly while the chat is unread.
 */
export function resolveChatActivity(
  run: { status: string; completedAt?: number; updatedAt: number } | null,
  unread: boolean,
): ThreadActivityStatus {
  const status = resolveThreadActivity(run, { lastReadAt: Number.POSITIVE_INFINITY })
  if (status !== 'completed' || !unread || !run) return status
  if (run.status === 'completed') return 'ready'
  return run.status === 'failed' || run.status === 'cancelled' ? run.status : status
}

function unreviewed(
  run: { completedAt?: number; updatedAt: number },
  participant: { lastReadAt?: number; markedUnreadAt?: number } | null,
): boolean {
  return Boolean(participant?.markedUnreadAt) || (participant?.lastReadAt ?? 0) < (run.completedAt ?? run.updatedAt)
}

export const THREAD_ACTIVITY_LABELS: Record<ThreadActivityStatus, string> = {
  idle: 'New thread', working: 'Working', needs_input: 'Needs your answer', ready: 'Finished, ready to read',
  completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled',
}

/** What to look at first: an answer someone waits for, then a failure, then a result to read, then work under way. */
const ACTIVITY_PRIORITY = [
  { status: 'needs_input', label: 'needs your answer' },
  { status: 'failed', label: 'failed' },
  { status: 'ready', label: 'finished' },
  { status: 'working', label: 'working' },
] as const

export function summarizeThreadActivity(activity: readonly ThreadActivity[]) {
  return ACTIVITY_PRIORITY
    .map(({ status, label }) => ({ status, label, count: activity.filter(item => item.status === status).length }))
    .filter(item => item.count > 0)
}

/** The one status an agent's badge shows, or null when nothing is going on. */
export function leadingThreadActivity(activity: readonly ThreadActivity[]) {
  return summarizeThreadActivity(activity)[0] ?? null
}
