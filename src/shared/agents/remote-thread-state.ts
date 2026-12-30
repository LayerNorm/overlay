import { parseLocalThreadCopyBody } from './local-thread-copy'
import type { SyncedMessage } from './synced-thread-messages'
import { COMPUTER_PAGE_WINDOW_MS, computerPageOpen } from './your-computers'

/**
 * A synced thread continued on its computer from another device (internal/develop/private-threads.md, "From a browser"):
 * whether that computer can take a message, and where the last one stands. From `convex/agents/remoteThreads:state`.
 */
type RemoteComputer = { known: boolean; removed: boolean; off: boolean; remoteSeenAt: number | null }
type RemoteTurn = { status: string; deadlineAt: number; seenAt: number } | null

export type RemoteAvailability = 'unknown' | 'online' | 'offline' | 'off' | 'removed'

export function remoteAvailability(computer: RemoteComputer | undefined, now: number): RemoteAvailability {
  if (!computer) return 'unknown'
  if (!computer.known) return 'offline'
  if (computer.removed) return 'removed'
  if (computer.off) return 'off'
  return computerPageOpen(computer, now) ? 'online' : 'offline'
}

/** Where the last turn sent from a browser stands. */
export function remotePhase(command: RemoteTurn | undefined, now: number): 'idle' | 'running' | 'missed' | 'lost' | 'failed' {
  if (!command || command.status === 'done') return 'idle'
  if (command.status === 'failed') return 'failed'
  if (command.status === 'pending') return command.deadlineAt > now ? 'running' : 'missed'
  return command.seenAt > now - COMPUTER_PAGE_WINDOW_MS ? 'running' : 'lost'
}

/** The synced messages with the turn in progress after them. */
export function withRemoteTurn<Message extends SyncedMessage>(saved: readonly Message[], sent: { id: string; text: string } | null, bodies: readonly string[]): Message[] {
  const messages = [...saved]
  const put = (message: Message) => {
    const at = messages.findIndex(({ id }) => id === message.id)
    if (at === -1) messages.push(message)
    else messages[at] = message
  }
  if (sent && !messages.some(({ id }) => id === sent.id)) put({ id: sent.id, role: 'user', parts: [{ type: 'text', text: sent.text }] } as unknown as Message)
  for (const body of bodies) {
    const message = parseLocalThreadCopyBody(body)
    if (message) put(message as unknown as Message)
  }
  return messages
}
