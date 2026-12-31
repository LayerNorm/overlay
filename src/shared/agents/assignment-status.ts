import type { ThreadActivityStatus } from './thread-activity'

/** How handed-off work is going, in the words every thread status uses. */
export function assignmentActivityStatus(status: string): ThreadActivityStatus {
  switch (status) {
    case 'queued':
    case 'publication_pending':
    case 'running':
    case 'waiting_for_children': return 'working'
    case 'waiting_for_input':
    case 'waiting_for_approval':
    case 'waiting_for_authorization':
    case 'waiting_for_resources': return 'needs_input'
    case 'completed': return 'completed'
    case 'failed': return 'failed'
    case 'cancelled': return 'cancelled'
    default: return 'idle'
  }
}
