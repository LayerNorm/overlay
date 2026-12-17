import 'server-only'
import { createHash } from 'node:crypto'

/** Loaded from a confirmed personal automation, never from webhook attributes. */
type Binding = {
  workspaceId: string
  ownerId: string
  connectionId: string
  automationId: string
  revision: number
  enabledAt: number
  instructions: string
}

type Message = {
  id: string
  threadId: string
  receivedAt: number
  labels: readonly string[]
  fromSelf: boolean
  // The adapter must check the original sender, Reply-To and reply headers.
  safeReplyDestination: boolean
  latestMessageId: string
  hasDraft: boolean
  body: string
}

type Draft = { id: string; threadId: string }
export type GmailDraftPorts = {
  /** Recheck owner, connected account, active revision, tool policy and budget. */
  authorized(binding: Binding): Promise<boolean>
  read(binding: Binding, messageId: string): Promise<Message>
  /** A text-only model call without tools or memory. */
  compose(instructions: string, untrustedEmail: string): Promise<string>
  /** Atomic durable claim. A pending write must be reconciled before any retry. */
  reserve(binding: Binding, key: string): Promise<'claimed' | 'pending' | 'completed'>
  /** Reply in the original conversation. Resolve headers from Gmail, never from model output. */
  createReplyDraft(binding: Binding, messageId: string, body: string): Promise<Draft>
  complete(key: string, draftId: string): Promise<void>
}

function disposition(message: Message, messageId: string, enabledAt: number) {
  if (message.id !== messageId || !message.threadId || !Number.isFinite(message.receivedAt)) return 'review'
  if (message.receivedAt < enabledAt || message.fromSelf || !message.labels.includes('INBOX')
    || message.labels.some(label => ['SENT', 'DRAFT', 'TRASH', 'SPAM'].includes(label))) return 'ignored'
  if (!message.safeReplyDestination || message.latestMessageId !== messageId || message.hasDraft) return 'review'
  return null
}

/** Called after receipt deduplication and serialization per Gmail thread. */
export async function draftGmailReply(
  binding: Binding,
  messageId: string,
  ports: GmailDraftPorts,
) {
  if (!messageId || !Number.isFinite(binding.enabledAt) || !await ports.authorized(binding)) return 'blocked'
  const message = await ports.read(binding, messageId)
  const stop = disposition(message, messageId, binding.enabledAt)
  if (stop) return stop

  const body = await ports.compose(binding.instructions, message.body)
  if (!body.trim()) return 'review'
  if (!await ports.authorized(binding)) return 'blocked'
  const current = await ports.read(binding, messageId)
  if (current.threadId !== message.threadId || disposition(current, messageId, binding.enabledAt)) return 'review'

  // Deduplicate the effect across webhook redelivery, retries and overlapping rules on one account.
  const key = createHash('sha256').update(JSON.stringify([
    'gmail-reply-draft', binding.workspaceId, binding.ownerId, binding.connectionId, messageId,
  ])).digest('hex')
  const claim = await ports.reserve(binding, key)
  if (claim === 'completed') return 'duplicate'
  if (claim === 'pending') return 'review'
  try {
    const draft = await ports.createReplyDraft(binding, messageId, body)
    if (!draft.id || draft.threadId !== message.threadId) return 'review'
    await ports.complete(key, draft.id)
    return 'drafted'
  } catch (_error) {
    // Gmail may have accepted the request. Keep the pending reservation.
    return 'review'
  }
}
