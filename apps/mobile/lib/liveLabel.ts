import {
  TOOL_UI_DONE_STATES, buildAssistantVisualSegments, describeToolCall, getDescriptiveToolLabel, toolCallDescriptionText,
  type AssistantVisualSegment,
} from '@overlay/chat-core'
import { agentMessageProjection } from './agentThread'
import type { RoomMessageRecord } from './roomMessages'

/** What the agent is doing at this moment, in a few plain words. */
export function liveLabel(segments: readonly AssistantVisualSegment[]): string {
  const last = segments.at(-1)
  if (last?.kind === 'text') return 'Writing'
  if (last?.kind !== 'tools') return 'Thinking'
  const running = last.items.findLast((item) => item.kind === 'tool' && !TOOL_UI_DONE_STATES.has(item.state)
    && item.state !== 'input-error' && item.state !== 'output-error')
  if (running?.kind !== 'tool') return 'Thinking'
  const description = describeToolCall(running.name, running.toolInput, running.toolOutput, 'running')
  return description ? toolCallDescriptionText(description) : getDescriptiveToolLabel(running.name, running.toolInput, 'running')
}

/** The same for the reply being written in a conversation, or null when there is none. */
export function liveStep(messages: readonly RoomMessageRecord[]): string | null {
  const message = messages.findLast((item) => item.status === 'generating')
  return message ? liveLabel(buildAssistantVisualSegments(agentMessageProjection(message).blocks)) : null
}
