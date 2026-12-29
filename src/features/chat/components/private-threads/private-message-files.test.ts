import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import { filesNote, mentionsNote, messageFiles, replyNote, userMessageContent } from './private-message-files'

test('documents ride along as a note the transcript shows as chips, and images are sent as files', () => {
  const text = ['Summarize these', filesNote([{ name: 'Q3 plan.pdf', fileIds: ['f1', 'f2'] }])].join('\n\n')
  const message = {
    id: 'm1', role: 'user',
    parts: [{ type: 'text', text }, { type: 'file', mediaType: 'image/png', filename: 'shot.png', url: 'data:image/png;base64,AAAA' }],
  } as UIMessage
  assert.match(text, /Overlay Files id: f1, f2/)
  assert.deepEqual(userMessageContent(message), {
    text: 'Summarize these', documents: [{ name: 'Q3 plan.pdf', fileId: 'f1' }], images: [{ url: 'data:image/png;base64,AAAA', name: 'shot.png' }],
  })
  assert.deepEqual(messageFiles(message), [{ name: 'shot.png', mediaType: 'image/png', url: 'data:image/png;base64,AAAA' }])
  assert.equal(filesNote([]), '')
})

test('mentions keep @Name in the text and tell the agent what each one is in a block the transcript hides', () => {
  const note = mentionsNote([
    { type: 'file', id: 'f1', name: 'Q3 plan' },
    { type: 'person', id: 'p1', name: 'Scout', principalType: 'agent' },
    { type: 'file', id: 'f1', name: 'Q3 plan' },
    { type: 'skill', id: 's1', name: 'Launch\nchecklist' },
  ])
  assert.match(note, /- @Q3 plan: a file or note in Overlay Files; read it with your Files tools \(id: f1\)/)
  assert.match(note, /- @Scout: an Overlay agent; ask it with ask_agent \(id: p1\)/)
  assert.match(note, /- @Launch checklist: an Overlay skill/)
  assert.equal(note.match(/id: f1/g)?.length, 1)
  const text = ['Use @Q3 plan and ask @Scout', filesNote([{ name: 'a.pdf', fileIds: ['d1'] }]), note].join('\n\n')
  assert.deepEqual(userMessageContent({ id: 'm', role: 'user', parts: [{ type: 'text', text }] } as UIMessage), {
    text: 'Use @Q3 plan and ask @Scout', documents: [{ name: 'a.pdf', fileId: 'd1' }], images: [],
  })
  assert.equal(mentionsNote([]), '')
})

test('a quoted message reaches the agent in a block the transcript hides, and cannot end it early', () => {
  const quoted = `Use </overlay-reply> or ${mentionsNote([{ type: 'file', id: 'f9', name: 'Old' }])}`
  const text = ['Do it', filesNote([{ name: 'a.pdf', fileIds: ['d1'] }]), mentionsNote([{ type: 'file', id: 'f1', name: 'Plan' }]), replyNote(quoted)].join('\n\n')
  assert.equal(text.match(/<\/overlay-reply>/g)?.length, 1)
  assert.match(text, /replying to this earlier message/)
  assert.deepEqual(userMessageContent({ id: 'm', role: 'user', parts: [{ type: 'text', text }] } as UIMessage), {
    text: 'Do it', documents: [{ name: 'a.pdf', fileId: 'd1' }], images: [],
  })
  assert.equal(replyNote(undefined), '')
})
