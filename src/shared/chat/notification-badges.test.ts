import assert from 'node:assert/strict'
import test from 'node:test'
import { categorizeCollaborationUnreadNotifications } from './notification-badges'

test('categorizes unread collaboration notifications by the room type and scope they carry', () => {
  const counts = categorizeCollaborationUnreadNotifications([
    { conversationType: 'dm' },
    { conversationType: 'dm' },
    { conversationType: 'channel' },
    { conversationType: 'channel', conversationScope: 'personal' },
    { conversationType: 'personal' },
    {},
  ])

  // A personal channel counts under Personal mode's Channels, never the workspace's.
  assert.deepEqual(counts, { dms: 2, channels: 1, personalChannels: 1, total: 6 })
})

test('replies in agent threads and unlisted rooms never count as chats', () => {
  const counts = categorizeCollaborationUnreadNotifications([
    { conversationType: 'dm', agentThread: true },
    { conversationType: 'dm', conversationState: 'archived' },
    { conversationType: 'channel', conversationState: 'deleted' },
    { conversationType: 'dm' },
  ])
  assert.deepEqual(counts, { dms: 1, channels: 0, personalChannels: 0, total: 1 })
})
