import {
  buildAssistantVisualSequence,
  describeToolCall,
  type ToolVisualBlock,
} from '@overlay/chat-core'

import { NATIVE_AGENT_INPUT_PART, readNativeAgentInput } from './native-agent-input'

/** A message as its plan and tool calls need it, whichever app loaded it. */
export type ActivityMessage = {
  id: string
  authorKind: string
  createdAt: number
  status?: 'generating' | 'completed' | 'error'
  parts?: unknown[]
  /** Waits for the person, when no part of the message says so. */
  waiting?: boolean
  agentPlan?: ReadonlyArray<{ id: string; title: string; status: string }>
}

export type ThreadPlan = {
  steps: ReadonlyArray<{ id: string; title: string; status: string }>
  phase: 'active' | 'waiting' | 'ended'
}

/** A plan and the reply that made it, when that is known (a private thread keeps only its newest plan). */
export type ReplyPlan = ThreadPlan & { messageId?: string; createdAt?: number }

export type ThreadEdit = { path: string; added: number; removed: number }

export type ThreadActivity = {
  plan: ThreadPlan | null
  /** Every loaded reply's plan, newest first. */
  plans: ReplyPlan[]
  calls: ToolVisualBlock[]
  edits: ThreadEdit[]
}

function planPhase(message: ActivityMessage): ThreadPlan['phase'] {
  if (message.waiting) return 'waiting'
  if (message.status !== 'generating') return 'ended'
  const asks = message.parts?.some((part) => {
    const { type, data } = part as { type?: string; data?: unknown }
    return type === NATIVE_AGENT_INPUT_PART && readNativeAgentInput(data) !== undefined
  })
  return asks ? 'waiting' : 'active'
}

const isAgent = (message: ActivityMessage) => message.authorKind === 'agent' || message.authorKind === 'model'

/**
 * The saved activity with the loaded messages' newer versions, such as a live reply, and anything after it. Loaded
 * messages from before the saved activity are left out: whatever is between the two isn't loaded.
 */
export function withLiveActivity(saved: readonly ActivityMessage[], loaded: readonly ActivityMessage[]): readonly ActivityMessage[] {
  const newest = saved.at(-1)
  if (!newest) return loaded
  const live = new Map(loaded.map(message => [message.id, message]))
  const known = new Set(saved.map(message => message.id))
  return [
    ...saved.map(message => live.get(message.id) ?? message),
    ...loaded.filter(message => !known.has(message.id) && message.createdAt >= newest.createdAt),
  ]
}

/**
 * What an agent thread did, read from its transcript: each reply's plan, every tool call in order and the
 * files it changed with line counts.
 */
export function threadActivity(messages: readonly ActivityMessage[]): ThreadActivity {
  const agentMessages = messages.filter(isAgent)
  const plans = agentMessages.flatMap((message): ReplyPlan[] => message.agentPlan?.length
    ? [{ messageId: message.id, createdAt: message.createdAt, steps: message.agentPlan, phase: planPhase(message) }]
    : []).reverse()
  const calls = agentMessages.flatMap((message) =>
    buildAssistantVisualSequence(message.parts).filter((block): block is ToolVisualBlock => block.kind === 'tool'))
  const edits = new Map<string, ThreadEdit>()
  for (const call of calls) {
    if (call.state !== 'output-available') continue
    const description = describeToolCall(call.name, call.toolInput, call.toolOutput, 'complete')
    const path = description?.title ?? description?.target
    if (!description || !path || (description.added === undefined && description.removed === undefined)) continue
    const edit = edits.get(path) ?? { path, added: 0, removed: 0 }
    edits.set(path, { path, added: edit.added + (description.added ?? 0), removed: edit.removed + (description.removed ?? 0) })
  }
  return {
    plan: plans[0] ?? null,
    plans,
    calls,
    edits: [...edits.values()],
  }
}
