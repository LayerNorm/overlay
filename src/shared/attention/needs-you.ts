/**
 * What is waiting on the signed-in person right now: an agent's question or tool approval that blocks its run, and
 * a task an agent finished that they review. The question card (in the app and, on desktop, over every app) shows
 * these one at a time, oldest first.
 */
export type NeedsYouThread = {
  conversationId: string
  title: string
  /** The thread's agent, for its avatar and link; absent for an AI chat. */
  agentId: string | null
  conversationType: 'personal' | 'dm' | 'channel'
  scope: 'personal' | 'workspace'
}

export type NeedsYouItem =
  | {
    kind: 'question'
    id: string
    runId: string
    token: string
    /** Encoded with `encodeRunQuestions`; decode with `decodeRunQuestions`. */
    question: string
    requestedAt: number
    thread: NeedsYouThread
  }
  | {
    kind: 'approval'
    id: string
    runId: string
    token: string
    requests: Array<{ approvalId: string; toolCallId: string; toolName: string; input: unknown }>
    requestedAt: number
    thread: NeedsYouThread
  }
  | {
    kind: 'review'
    id: string
    taskId: string
    title: string
    /** Who did the work: the task's assignee principal (an agent, usually). */
    assigneePrincipalId: string | null
    requestedAt: number
  }

/** The most the card ever shows; more than this many at once is a page, not a card. */
export const NEEDS_YOU_LIMIT = 20

export function needsYouKey(item: NeedsYouItem): string {
  return `${item.kind}:${item.id}`
}
