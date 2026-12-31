import assert from 'node:assert/strict'
import test from 'node:test'
import { exportFileName, exportMarkdown, exportText } from './text'

const chat = [
  { role: 'user', content: 'Hello' },
  { role: 'assistant', content: '', parts: [{ type: 'reasoning', text: 'hidden' }, { type: 'text', text: 'Hi' }, { type: 'text', text: ' there' }] },
]

test('a chat is copied with who said what, and never its thinking', () => {
  assert.equal(exportMarkdown(chat), '### User\n\nHello\n\n---\n\n### Assistant\n\nHi there\n')
})

test('JSON names the kind, and keeps a note as it is', () => {
  assert.deepEqual(JSON.parse(exportText('json', 'Trip', chat, { createdAt: 1 })), {
    type: 'chat', title: 'Trip', metadata: { createdAt: 1, title: 'Trip' },
    messages: [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Hi there' }],
  })
  assert.equal(JSON.parse(exportText('json', 'Trip', '# Plan')).content, '# Plan')
})

test('the file is named after the title', () => {
  assert.equal(exportFileName('Trip to Rome!', 'docx'), 'trip_to_rome_.docx')
  assert.equal(exportFileName('', 'pdf'), 'export.pdf')
})
