import type { UIMessage } from 'ai'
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

/**
 * The thread's messages as the panel's Progress and Changes read them. They stay in the page. A turn ends when it asks
 * for approval, but the latest reply is still open until the person decides.
 */
export function privateTranscript(messages: readonly UIMessage[], running: boolean): RoomTranscriptMessage[] {
  return messages.map((message, index) => ({
    id: message.id,
    authorKind: message.role === 'assistant' ? 'agent' : 'human',
    createdAt: index,
    status: message.role === 'assistant' && index === messages.length - 1
      && (running || pendingPrivateApprovals(message).length > 0) ? 'generating' : 'completed',
    parts: message.parts,
  }))
}
