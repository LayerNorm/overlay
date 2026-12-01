import { api, queryConvex, type Id } from './convexClient'
import type { MessageWindowHandle } from './messageWindow'

/** The message's reply thread, null if it can't be read, or undefined if the transcript changed meanwhile. */
export type OpenedMessage = { threadRootMessageId: string | null } | null | undefined

/**
 * Opens the page around a message, if it belongs to this timeline (`threadRootMessageId` is null for the main one).
 * Otherwise the caller opens its reply thread.
 */
export async function openRoomMessage(messages: () => MessageWindowHandle | undefined, args: { workspaceId: string; conversationId: Id<'conversations'> },
  threadRootMessageId: string | null, messageId: string): Promise<OpenedMessage> {
  const opened = messages()
  const place = await queryConvex(api.collaboration.rooms.messagePlace, { ...args, messageId })
  if (!opened || messages() !== opened) return undefined
  if (!place) return null
  if (place.threadRootMessageId === threadRootMessageId) opened.openAround({ createdAt: place.createdAt, insertedAt: place.insertedAt })
  return { threadRootMessageId: place.threadRootMessageId }
}
