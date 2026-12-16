import { FOLLOW_UP_PART, parseFollowUps, textFollowUps } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'

/** Only the final visible answer is considered. No tool inputs, history, or extra model request. */
type Reply = {
  id: string
  role?: string
  authorKind?: string
  status?: string
  deletedAt?: number
  parts?: readonly unknown[]
}

export type FollowUp = { id: string; suggestions: string[] }

export function completedReply(message: Reply | null | undefined): FollowUp | undefined {
  if (!message || message.deletedAt || (message.status && message.status !== 'completed')) return
  if (message.authorKind ? !['agent', 'model'].includes(message.authorKind) : message.role !== 'assistant') return
  const parts = message.parts ?? []
  // Local SDK messages keep metadata on the text. Stored chat messages use a separate non-rendered part.
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index] as { type?: string; text?: unknown } | null
    if (!part) continue
    if (part.type === FOLLOW_UP_PART) {
      const suggestions = parseFollowUps(part.text)
      if (suggestions.length) return { id: message.id, suggestions }
      return
    }
    if (part.type === 'text' || part.type === 'output-text') {
      const suggestions = textFollowUps(part)
      if (suggestions.length && typeof part.text === 'string' && part.text.trim()) return { id: message.id, suggestions }
      return
    }
    if (part.type?.startsWith('tool-') || part.type === 'step-start') return
  }
}
