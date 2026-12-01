import type { UIMessage } from 'ai'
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

type ApprovalPart = { type: string; state?: string; input?: unknown; approval?: { id: string } }

export function pendingPrivateApprovals(message: Pick<UIMessage, 'parts'>): ToolApprovalRequest[] {
  return (message.parts as unknown as ApprovalPart[]).flatMap((part) => (
    part.type.startsWith('tool-') && part.state === 'approval-requested' && part.approval
      ? [{ id: part.approval.id, toolName: part.type.slice('tool-'.length), input: part.input }]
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
  const step = last.parts.slice(last.parts.findLastIndex((part) => part.type === 'step-start') + 1) as unknown as CallPart[]
  const calls = step.filter((part) => part.type.startsWith('tool-') || part.type === 'dynamic-tool')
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
  message: UIMessage
  /** Goes on from the reply above it: a long reply is saved as several messages but reads as one. */
  continues: boolean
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
  const gapBefore = options.hasGap ? older.length : -1
  const rows = [...older, ...privateThreadRows(tail, options.running)].map((row, index, all) => ({
    ...row,
    continues: index !== gapBefore && row.message.role === 'assistant' && all[index - 1]?.message.role === 'assistant',
  }))
  return { rows, gapBefore }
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
