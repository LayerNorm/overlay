import { v } from 'convex/values'

/** What a browser may ask a synced thread's computer: a message, answers to what the reply waits for, or stop. */
export const remoteThreadInput = v.union(
  v.object({ kind: v.literal('message'), id: v.string(), text: v.string() }),
  v.object({
    kind: v.literal('answers'),
    approvals: v.array(v.object({ id: v.string(), approved: v.boolean() })),
    answers: v.array(v.object({ toolCallId: v.string(), answer: v.string() })),
  }),
  v.object({ kind: v.literal('stop') }),
)
