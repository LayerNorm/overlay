export type ConversationNotification = {
  conversationType?: 'personal' | 'dm' | 'channel'
  conversationScope?: 'personal'
  /** A reply in an agent's thread, which is listed under Agents. */
  agentThread?: true
  conversationState?: 'archived' | 'deleted'
}

export type CollaborationUnreadCounts = {
  dms: number
  channels: number
  /** Unread notifications from the viewer's personal channels (Personal mode). */
  personalChannels: number
  total: number
}

/**
 * Splits unread collaboration notifications into the DM, channel and personal channel subviews by the room type and
 * scope each notification carries. They count only rooms the Chats lists show: a reply in an agent's thread belongs to
 * Agents, and an archived or deleted room is not listed.
 */
export function categorizeCollaborationUnreadNotifications(
  notifications: readonly ConversationNotification[],
): CollaborationUnreadCounts {
  let dms = 0
  let channels = 0
  let personalChannels = 0
  let total = 0
  for (const notification of notifications) {
    if (notification.agentThread || notification.conversationState) continue
    total += 1
    if (notification.conversationType === 'dm') dms += 1
    else if (notification.conversationType === 'channel' && notification.conversationScope === 'personal') personalChannels += 1
    else if (notification.conversationType === 'channel') channels += 1
  }
  return { dms, channels, personalChannels, total }
}
