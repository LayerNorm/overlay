import type { UIMessage } from 'ai'
import { isToolUIPart } from 'ai'
import { QUESTION_PART } from './private-thread-view'

export type RemoteAnswers = { approvals: { id: string; approved: boolean }[]; answers: { toolCallId: string; answer: string }[] }

/** The reply with the person's answers in it, as `useChat` marks them, so it shows and continues the same way. */
export function withAnswers(message: UIMessage, { approvals, answers }: RemoteAnswers): UIMessage {
  let changed = false
  const parts = message.parts.map((part) => {
    if (!isToolUIPart(part)) return part
    const decided = part.state === 'approval-requested' ? approvals.find(({ id }) => id === part.approval.id) : undefined
    const answered = part.type === QUESTION_PART && part.state === 'input-available'
      ? answers.find(({ toolCallId }) => toolCallId === part.toolCallId) : undefined
    if (!decided && !answered) return part
    changed = true
    return (decided
      ? { ...part, state: 'approval-responded', approval: { id: decided.id, approved: decided.approved } }
      : { ...part, state: 'output-available', output: { answer: answered!.answer } }) as typeof part
  })
  return changed ? { ...message, parts } : message
}
