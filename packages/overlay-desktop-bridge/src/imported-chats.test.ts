import assert from 'node:assert/strict'
import test from 'node:test'
import {
  IMPORTED_MESSAGE_MAX_CHARACTERS, importedChat, importedChatTranscript, importedMessageWords, importedTime, tidyImportedMessages, type ImportedMessage,
} from './imported-chats'

const say = (role: ImportedMessage['role'], text: string, extra: Partial<ImportedMessage> = {}): ImportedMessage => ({ role, text, at: null, ...extra })

test('an action without words joins what was said before it, and empty messages are dropped', () => {
  assert.deepEqual(tidyImportedMessages([
    say('user', 'Fix it'), say('assistant', 'Looking.'), say('assistant', '', { actions: ['Read  a.ts'] }), say('assistant', '   '),
  ]), [say('user', 'Fix it'), say('assistant', 'Looking.', { actions: ['Read a.ts'] })])
})

test('a very long message is kept as several, whole', () => {
  const text = 'a'.repeat(IMPORTED_MESSAGE_MAX_CHARACTERS + 5)
  const parts = tidyImportedMessages([say('assistant', text, { actions: ['Ran it'], files: ['a.pdf'] })])
  assert.equal(parts.map(part => part.text).join(''), text)
  assert.deepEqual(parts.map(part => [Boolean(part.files), Boolean(part.actions)]), [[true, false], [false, true]])
})

test('a chat the person never wrote in is not imported, and an untitled one gets their first words', () => {
  const input = { source: 'claude' as const, sourceId: '1', title: null }
  assert.equal(importedChat({ ...input, messages: [say('assistant', 'Hi')] }), null)
  assert.equal(importedChat({ ...input, messages: [say('user', 'Plan my week', { at: 5 })] })?.title, 'Plan my week')
})

test('dates are read as seconds, milliseconds or text', () => {
  assert.equal(importedTime(1_766_000_000), 1_766_000_000_000)
  assert.equal(importedTime(1_766_000_000_000), 1_766_000_000_000)
  assert.equal(importedTime('2026-05-02T00:00:00Z'), Date.UTC(2026, 4, 2))
  assert.equal(importedTime('soon'), null)
})

test('the agent reads old actions and files as words, and the newest part of a long chat', () => {
  assert.equal(importedMessageWords(say('assistant', 'Done', { actions: ['Ran tests'], files: ['a.png'] })), 'Done\n(attached a.png; not included)\n(did: Ran tests)')
  const text = importedChatTranscript([say('user', 'oldest'), ...Array.from({ length: 80 }, (_, index) => say('assistant', `${index} `.padEnd(1_000, 'x'))), say('user', 'newest')])
  assert.ok(text.length <= 60_010 && text.startsWith('…') && text.endsWith('Person: newest') && !text.includes('oldest'))
})
