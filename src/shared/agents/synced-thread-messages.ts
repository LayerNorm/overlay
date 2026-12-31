import type { RunQuestion } from '@layernorm/overlay-agent-bridge-protocol/run-questions'

/**
 * How a thread from someone's computer reads, wherever it is shown (internal/develop/private-threads.md): which
 * messages are one reply, and what a reply still waits for. Messages are AI SDK UI messages, typed by shape so apps
 * without that package can use this too.
 */
export type SyncedMessage = { id: string; role: string; parts: readonly { type: string }[]; metadata?: unknown }

type ToolPart = {
  type: string
  toolCallId?: string
  toolName?: string
  state?: string
  input?: unknown
  output?: unknown
  approval?: { id: string; approved?: boolean }
}

export const QUESTION_PART = 'tool-harness_report_blocker'

function toolPart(part: { type: string }): ToolPart | null {
  return part.type.startsWith('tool-') || part.type === 'dynamic-tool' ? part as ToolPart : null
}

/** Tools with a type of their own carry their name in it. Tools supplied at runtime carry it in `toolName`. */
const toolName = (part: ToolPart) => part.type === 'dynamic-tool' ? part.toolName ?? '' : part.type.slice('tool-'.length)

export function pendingPrivateApprovals(message: Pick<SyncedMessage, 'parts'>): Array<{ id: string; toolName: string; input: unknown }> {
  return message.parts.flatMap((raw) => {
    const part = toolPart(raw)
    return part?.state === 'approval-requested' && part.approval?.id
      ? [{ id: part.approval.id, toolName: toolName(part), input: part.input }] : []
  })
}

/** Questions still waiting for an answer. The desktop app checked their shape before asking. */
export function pendingPrivateQuestions(message: Pick<SyncedMessage, 'parts'>): Array<{ toolCallId: string; questions: RunQuestion[] }> {
  return message.parts.flatMap((raw) => {
    const part = raw as ToolPart
    const questions = (part.input as { questions?: unknown } | undefined)?.questions
    return part.type === QUESTION_PART && part.state === 'input-available' && part.toolCallId && Array.isArray(questions)
      ? [{ toolCallId: part.toolCallId, questions: questions as RunQuestion[] }] : []
  })
}

export function waitsForPerson(message: Pick<SyncedMessage, 'parts'>): boolean {
  return pendingPrivateApprovals(message).length > 0 || pendingPrivateQuestions(message).length > 0
}

const lastStep = (parts: SyncedMessage['parts']) => parts.slice(parts.findLastIndex((part) => part.type === 'step-start') + 1)

/** Whether the latest reply has everything it waited for. A step with no answer never continues by itself. */
export function privateReplyAnswered({ messages }: { messages: readonly SyncedMessage[] }): boolean {
  const last = messages.at(-1)
  if (last?.role !== 'assistant') return false
  const calls = lastStep(last.parts).flatMap((part) => toolPart(part) ?? [])
  return calls.some((part) => part.state === 'approval-responded' || (part.type === QUESTION_PART && part.state === 'output-available'))
    && calls.every((part) => ['output-available', 'output-error', 'output-denied', 'approval-responded'].includes(part.state ?? ''))
}

/** Messages in order, each reply's messages together. */
export function replyGroups<Message extends SyncedMessage>(messages: readonly Message[]): Message[][] {
  const groups: Message[][] = []
  for (const message of messages) {
    if (message.role === 'system') continue
    const previous = groups.at(-1)
    if (continuesReply(previous, message)) previous!.push(message)
    else groups.push([message])
  }
  return groups
}

export function continuesReply(previous: readonly SyncedMessage[] | undefined, message: SyncedMessage): boolean {
  return message.role === 'assistant' && previous?.[0]?.role === 'assistant'
}

const joined = new WeakMap<SyncedMessage, { pieces: readonly SyncedMessage[]; message: SyncedMessage }>()

/**
 * One reply's messages as one message, with the first one's id. The same object while no part changes, so a finished
 * reply isn't laid out again on every update of the live one.
 */
export function joinedReply<Message extends SyncedMessage>(pieces: readonly Message[]): Message {
  const first = pieces[0]!
  if (pieces.length === 1) return first
  const last = pieces.at(-1)!
  const saved = joined.get(last)
  if (saved && saved.pieces.length === pieces.length && saved.pieces.every((piece, index) => piece === pieces[index])) {
    return saved.message as Message
  }
  const message = { ...first, parts: pieces.flatMap(piece => [...piece.parts]) } as Message
  joined.set(last, { pieces: [...pieces], message })
  return message
}

export type RemoteAnswers = { approvals: { id: string; approved: boolean }[]; answers: { toolCallId: string; answer: string }[] }
export const NO_REMOTE_ANSWERS: RemoteAnswers = { approvals: [], answers: [] }

/** The reply with the person's answers in it, as `useChat` marks them, so it shows and continues the same way. */
export function withAnswers<Message extends SyncedMessage>(message: Message, { approvals, answers }: RemoteAnswers): Message {
  let changed = false
  const parts = message.parts.map((raw) => {
    const part = toolPart(raw)
    if (!part) return raw
    const decided = part.state === 'approval-requested' ? approvals.find(({ id }) => id === part.approval?.id) : undefined
    const answered = part.type === QUESTION_PART && part.state === 'input-available'
      ? answers.find(({ toolCallId }) => toolCallId === part.toolCallId) : undefined
    if (!decided && !answered) return raw
    changed = true
    return decided
      ? { ...part, state: 'approval-responded', approval: { id: decided.id, approved: decided.approved } }
      : { ...part, state: 'output-available', output: { answer: answered!.answer } }
  })
  return changed ? { ...message, parts } : message
}

/** What an answered reply sends back: only the last step's answers, since earlier ones are already saved. */
export function replyAnswers(reply: SyncedMessage): RemoteAnswers {
  return {
    approvals: reply.parts.flatMap((raw) => {
      const { state, approval } = raw as ToolPart
      return state === 'approval-responded' && approval ? [{ id: approval.id, approved: approval.approved === true }] : []
    }),
    answers: lastStep(reply.parts).flatMap((raw) => {
      const { type, state, toolCallId, output } = raw as ToolPart
      const answer = (output as { answer?: unknown } | undefined)?.answer
      return type === QUESTION_PART && state === 'output-available' && toolCallId && typeof answer === 'string' ? [{ toolCallId, answer }] : []
    }),
  }
}
