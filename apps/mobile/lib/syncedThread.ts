import type { FunctionReturnType } from 'convex/server'
import { parseLocalThreadCopyBody } from '../../../src/shared/agents/local-thread-copy'
import type { SyncedMessage } from '../../../src/shared/agents/synced-thread-messages'
import type { api } from '../services/convexClient'
import type { RoomMessagePart, RoomMessageRecord } from './roomMessages'

/** A thread from one of the person's computers, as the conversation screens draw it (internal/develop/private-threads.md). */

export type ComputerThread = NonNullable<FunctionReturnType<typeof api.agents.localThreadCopies.list>>[number]

export function syncedMessages(rows: readonly { body: string }[]): SyncedMessage[] {
  return rows.flatMap((row) => parseLocalThreadCopyBody(row.body) ?? [])
}

export function syncedRoomMessage(message: SyncedMessage, live = false): RoomMessageRecord {
  const parts = message.parts as readonly RoomMessagePart[]
  return {
    id: message.id,
    authorKind: message.role === 'user' ? 'human' : 'agent',
    content: parts.flatMap((part) => part.type === 'text' && part.text ? [part.text] : []).join('\n\n'),
    parts: [...parts],
    // The copy keeps no times.
    createdAt: 0,
    status: live ? 'generating' : 'completed',
  }
}

/** Ids for what the phone sends to a computer. */
export function remoteId(): string {
  return `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`
}
