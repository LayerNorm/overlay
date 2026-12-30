import assert from 'node:assert/strict'
import test from 'node:test'
import { conversationMenu, type ConversationMenuActions } from './conversation-menu'

const labels = (actions: ConversationMenuActions) =>
  conversationMenu(actions).map((group) => group.flatMap((action) => action ? [action.label] : [])).filter((group) => group.length)

test('only what can be done is offered, and toggles say what they will do', () => {
  const run = () => {}
  assert.deepEqual(labels({ onArchive: run }), [['Archive']])
  assert.deepEqual(labels({ pinned: true, onPin: run, unread: true, onUnread: run, muted: true, onMute: run, archived: true, onArchive: run }),
    [['Unpin', 'Mark as read', 'Unmute'], ['Restore']])
  assert.deepEqual(labels({ onPin: run, onUnread: run, onMute: run }), [['Pin', 'Mark as unread', 'Mute']])
})

test('a toggle asks for the opposite of what is', () => {
  const asked: boolean[] = []
  for (const pinned of [true, false]) {
    for (const action of conversationMenu({ pinned, onPin: (next) => asked.push(next) }).flat()) if (action) action.onSelect?.()
  }
  assert.deepEqual(asked, [false, true])
})
