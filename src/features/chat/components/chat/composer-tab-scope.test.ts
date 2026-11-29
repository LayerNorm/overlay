import assert from 'node:assert/strict'
import test from 'node:test'
import { composerTabScope } from './composer-tab-scope'

test('the chat composer shows a chip only when its message can carry the tab', () => {
  const composer = {
    activeChatId: 'c1', composerMode: 'chat', generationMode: 'text', generationChip: null,
    isActiveLoading: false, isTemporaryChat: false,
  }
  assert.equal(composerTabScope(composer), 'chat:c1')
  const hidden = [
    { composerMode: 'automate' }, { generationMode: 'image' }, { generationChip: 'video' },
    { isActiveLoading: true }, { isTemporaryChat: true },
  ]
  for (const change of hidden) assert.equal(composerTabScope({ ...composer, ...change }), undefined, JSON.stringify(change))
})
