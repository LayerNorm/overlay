import assert from 'node:assert/strict'
import test from 'node:test'
import { completedReply, replySuggestions } from './reply-suggestions'

test('only the completed answer supplies suggestions', () => {
  const message = { id: 'm', authorKind: 'agent', parts: [
    { type: 'text', text: 'Checking.' }, { type: 'tool-invocation', input: 'private' },
    { type: 'text', text: 'I can compare the two proposals.' },
  ] }
  for (const status of ['generating', 'cancelled', 'error']) assert.equal(completedReply({ ...message, status }), undefined)
  assert.equal(completedReply({ ...message, authorKind: 'user' }), undefined)
  const reply = completedReply({ ...message, status: 'completed' })
  assert.deepEqual(reply, { id: 'm', text: 'I can compare the two proposals.' })
  assert.equal(replySuggestions(reply!.text)[0], 'Please compare the two proposals.')
  assert.deepEqual(replySuggestions('Thanks!'), [])
  assert.match(replySuggestions('I recommend testing memory on an 8 GB build machine.')[0]!, /8 GB/)
})
