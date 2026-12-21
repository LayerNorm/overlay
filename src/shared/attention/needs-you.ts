/**
 * What is waiting on the signed-in person right now: an agent's question or tool approval that blocks its run, and
 * a task an agent finished that they review. The question card (in the app and, on desktop, over every app) shows
 * these one at a time: what blocks an agent first, then the newest reviews.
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

/** What still pops up after the person set aside everything asked up to `closedAt`. */
export function openNeedsYou(items: NeedsYouItem[], closedAt: number): NeedsYouItem[] {
  return items.filter(item => item.requestedAt > closedAt)
}

/** The time that sets all of these aside. It comes from the items, so a wrong clock on this device can't hide new ones. */
export function closeNeedsYouAt(items: NeedsYouItem[], closedAt: number): number {
  return items.reduce((latest, item) => Math.max(latest, item.requestedAt), closedAt)
}
