export type ConversationNotification = {
  conversationType?: 'personal' | 'dm' | 'channel'
  conversationScope?: 'personal'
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
 * scope each notification carries. `total` includes every notification, so Activity stays complete.
 */
export function categorizeCollaborationUnreadNotifications(
  notifications: readonly ConversationNotification[],
): CollaborationUnreadCounts {
  let dms = 0
  let channels = 0
  let personalChannels = 0
  for (const notification of notifications) {
    if (notification.conversationType === 'dm') dms += 1
    else if (notification.conversationType === 'channel' && notification.conversationScope === 'personal') personalChannels += 1
    else if (notification.conversationType === 'channel') channels += 1
  }
  return { dms, channels, personalChannels, total: notifications.length }
}
