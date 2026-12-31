import assert from 'node:assert/strict'
import test from 'node:test'
import { QUESTION_PART, privateReplyAnswered, replyAnswers, withAnswers } from './synced-thread-messages'

const reply = {
  id: 'r', role: 'assistant', parts: [
    { type: QUESTION_PART, toolCallId: 'old', state: 'output-available', output: { answer: 'Earlier' } },
    { type: 'step-start' },
    { type: 'tool-local_shell', toolCallId: 'a', state: 'approval-requested', approval: { id: 'ok' } },
    { type: QUESTION_PART, toolCallId: 'q', state: 'input-available', input: { questions: [] } },
  ],
}

test('a reply is sent back once all it waits for is answered, with only the last step’s answers', () => {
  const half = withAnswers(reply, { approvals: [{ id: 'ok', approved: false }], answers: [] })
  assert.equal(privateReplyAnswered({ messages: [half] }), false)
  const all = withAnswers(half, { approvals: [], answers: [{ toolCallId: 'q', answer: 'Blue' }] })
  assert.equal(privateReplyAnswered({ messages: [all] }), true)
  assert.deepEqual(replyAnswers(all), { approvals: [{ id: 'ok', approved: false }], answers: [{ toolCallId: 'q', answer: 'Blue' }] })
})
