import { getToolName, isToolUIPart, type UIMessage } from 'ai'
import { runPlanFromParts } from '@layernorm/overlay-agent-bridge-protocol/run-plan'
import type { RunQuestion } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { ToolApprovalRequest } from '@overlay/chat-react'
import type { RoomTranscriptMessage } from '@/components/providers/RoomTranscriptProvider'
import type { WorkspaceAgentLike } from './private-thread-types'

/** The agent's saved Permissions, read the same way as for its cloud turns. Anything but an explicit Auto asks. */
export function privateApprovalMode(agent: Pick<WorkspaceAgentLike, 'harness' | 'permissionMode'>): 'ask' | 'auto' {
  return agent.harness === 'overlay' && agent.permissionMode === 'auto' ? 'auto' : 'ask'
}

/**
 * Ask applies as soon as it is chosen in the panel, even if saving it is slow or fails. Auto applies only once saved.
 */
export function withUnsavedAsk<Agent extends { permissionMode?: string }>(
  agent: Agent,
  draft: { dirty: boolean; permissionMode: 'ask' | 'auto' },
): Agent {
  return draft.dirty && draft.permissionMode === 'ask' ? { ...agent, permissionMode: 'ask' } : agent
}

// Desktop tools encode their name in the type. Tools supplied at runtime carry it in toolName.
export function pendingPrivateApprovals(message: Pick<UIMessage, 'parts'>): ToolApprovalRequest[] {
  return message.parts.flatMap((part) => (
    isToolUIPart(part) && part.state === 'approval-requested' && part.approval?.id
      ? [{ id: part.approval.id, toolName: getToolName(part), input: part.input }]
      : []
  ))
}

export const QUESTION_PART = 'tool-harness_report_blocker'
type CallPart = { type: string; toolCallId: string; state?: string; input?: unknown }

/** Questions still waiting for an answer. The desktop app checked their shape before asking. */
export function pendingPrivateQuestions(message: Pick<UIMessage, 'parts'>): Array<{ toolCallId: string; questions: RunQuestion[] }> {
  return (message.parts as unknown as CallPart[]).flatMap((part) => {
    const questions = (part.input as { questions?: unknown } | undefined)?.questions
    return part.type === QUESTION_PART && part.state === 'input-available' && Array.isArray(questions)
      ? [{ toolCallId: part.toolCallId, questions: questions as RunQuestion[] }] : []
  })
}

/** Whether the latest reply has everything it waited for. A step with no answer never continues by itself. */
export function privateReplyAnswered({ messages }: { messages: readonly UIMessage[] }): boolean {
  const last = messages.at(-1)
  if (last?.role !== 'assistant') return false
  const step = last.parts.slice(last.parts.findLastIndex((part) => part.type === 'step-start') + 1)
  const calls = step.filter(isToolUIPart)
  return calls.some((part) => part.state === 'approval-responded' || (part.type === QUESTION_PART && part.state === 'output-available'))
    && calls.every((part) => ['output-available', 'output-error', 'output-denied', 'approval-responded'].includes(part.state ?? ''))
}

/**
 * Continues a reply once per set of answers. useChat also checks when a turn ends, so without this a turn stopped
 * before its first step would start again by itself.
 */
export function createAnswerContinuation() {
  let fresh = false
  return {
    answered: () => { fresh = true },
    shouldContinue: (state: { messages: readonly UIMessage[] }) => {
      if (!fresh || !privateReplyAnswered(state)) return false
      fresh = false
      return true
    },
  }
}

export type PrivateThreadRow = {
  key: string
  /**
   * One message, or every message of one reply. A long reply is saved as several messages (the agent host saves each
   * part of it as it goes), but it is one reply: one "Worked for", one copy button, working until the last part ends.
   */
  messages: UIMessage[]
}

/**
 * Every loaded message as a flat list of rows, so a virtual list can take them as they are. `gapBefore` is the row
 * after the unloaded messages, or -1. Only the newest messages get a reply's shared key: what comes before a page's
 * first message isn't known until the page before it loads.
 */
export function privateThreadWindowRows(
  pages: readonly UIMessage[], tail: readonly UIMessage[], options: { running: boolean; hasGap: boolean },
): { rows: PrivateThreadRow[]; gapBefore: number } {
  const older = pages.filter(message => message.role !== 'system').map(message => ({ key: message.id, message }))
  const rows: PrivateThreadRow[] = []
  let gapBefore = -1
  ;[...older, ...privateThreadRows(tail, options.running)].forEach(({ key, message }, index) => {
    const atGap = options.hasGap && index === older.length
    if (atGap) gapBefore = rows.length
    const previous = rows.at(-1)
    if (!atGap && continuesReply(previous?.messages, message)) previous!.messages.push(message)
    else rows.push({ key, messages: [message] })
  })
  return { rows, gapBefore }
}

/** Messages in order, each reply's messages together. */
export function replyGroups(messages: readonly UIMessage[]): UIMessage[][] {
  const groups: UIMessage[][] = []
  for (const message of messages) {
    if (message.role === 'system') continue
    const previous = groups.at(-1)
    if (continuesReply(previous, message)) previous!.push(message)
    else groups.push([message])
  }
  return groups
}

function continuesReply(previous: readonly UIMessage[] | undefined, message: UIMessage): boolean {
  return message.role === 'assistant' && previous?.[0]?.role === 'assistant'
}

const joined = new WeakMap<UIMessage, { pieces: readonly UIMessage[]; message: UIMessage }>()

/**
 * One reply's messages as one message, with the first one's id. The same object while no part changes, so a finished
 * reply isn't laid out again on every update of the live one.
 */
export function joinedReply(pieces: readonly UIMessage[]): UIMessage {
  const first = pieces[0]!
  if (pieces.length === 1) return first
  const last = pieces.at(-1)!
  const saved = joined.get(last)
  if (saved && saved.pieces.length === pieces.length && saved.pieces.every((piece, index) => piece === pieces[index])) {
    return saved.message
  }
  const message = { ...first, parts: pieces.flatMap(piece => piece.parts) }
  joined.set(last, { pieces: [...pieces], message })
  return message
}

/**
 * The messages to show. From the moment a message is sent its reply has a row, empty until the first part arrives.
 * A reply's key comes from the message it answers, so the real reply takes over that row instead of remounting it.
 */
export function privateThreadRows(messages: readonly UIMessage[], running: boolean): Array<{ key: string; message: UIMessage }> {
  const rows = messages.flatMap((message, index) => {
    if (message.role === 'system') return []
    const previous = messages[index - 1]
    const answers = message.role === 'assistant' && previous?.role === 'user'
    return [{ key: answers ? `reply:${previous.id}` : message.id, message }]
  })
  const last = rows.at(-1)?.message
  if (running && last?.role === 'user') {
    const key = `reply:${last.id}`
    rows.push({ key, message: { id: key, role: 'assistant', parts: [] } })
  }
  return rows
}

export function waitsForPerson(message: Pick<UIMessage, 'parts'>): boolean {
  return pendingPrivateApprovals(message).length > 0 || pendingPrivateQuestions(message).length > 0
}

/** The thread's messages as the panel's Progress and Changes read them. They stay in the page. */
export function privateTranscript(messages: readonly UIMessage[], running: boolean): RoomTranscriptMessage[] {
  return messages.map((message, index) => {
    const latestReply = message.role === 'assistant' && index === messages.length - 1
    const plan = message.role === 'assistant' ? runPlanFromParts(message.parts) : null
    return {
      id: message.id,
      authorKind: message.role === 'assistant' ? 'agent' : 'human',
      createdAt: index,
      status: running && latestReply ? 'generating' : 'completed',
      parts: message.parts,
      ...(plan ? { agentPlan: plan } : {}),
      ...(latestReply && waitsForPerson(message) ? { waiting: true } : {}),
    }
  })
}
