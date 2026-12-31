import type { UIMessage } from 'ai'
import { runPlanFromParts } from '@layernorm/overlay-agent-bridge-protocol/run-plan'
import type { RoomTranscriptMessage } from '@/components/providers/RoomTranscriptProvider'
import { continuesReply, privateReplyAnswered, waitsForPerson } from '@/shared/agents/synced-thread-messages'
import type { WorkspaceAgentLike } from './private-thread-types'

export {
  QUESTION_PART, joinedReply, pendingPrivateApprovals, pendingPrivateQuestions, privateReplyAnswered, replyGroups, waitsForPerson,
} from '@/shared/agents/synced-thread-messages'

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
