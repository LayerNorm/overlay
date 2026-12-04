import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import { filesNote, messageFiles, userMessageContent } from './private-message-files'

test('documents ride along as a note the transcript shows as chips, and images are sent as files', () => {
  const text = ['Summarize these', filesNote([{ name: 'Q3 plan.pdf', fileIds: ['f1', 'f2'] }])].join('\n\n')
  const message = {
    id: 'm1', role: 'user',
    parts: [{ type: 'text', text }, { type: 'file', mediaType: 'image/png', filename: 'shot.png', url: 'data:image/png;base64,AAAA' }],
  } as UIMessage
  assert.match(text, /Overlay Files id: f1, f2/)
  assert.deepEqual(userMessageContent(message), {
    text: 'Summarize these', documents: ['Q3 plan.pdf'], images: [{ url: 'data:image/png;base64,AAAA', name: 'shot.png' }],
  })
  assert.deepEqual(messageFiles(message), [{ name: 'shot.png', mediaType: 'image/png', url: 'data:image/png;base64,AAAA' }])
  assert.equal(filesNote([]), '')
})
