import assert from 'node:assert/strict'
import test from 'node:test'
import { colleagueMentionInstructions } from './colleague-mentions'

const agents = [{ principalId: 'quill', name: 'Quill' }, { principalId: 'atlas', name: 'Atlas' }, { principalId: 'old', name: 'Old', archivedAt: 1 }] as never

test('an agent is told to ask the agents a message names, not itself or archived ones', () => {
  const said = (text: string) => colleagueMentionInstructions({ text, conversationId: 'c1', selfPrincipalId: 'quill', agents })
  assert.match(said('ask @Atlas what worries it'), /"Atlas"[\s\S]*post_message with conversationId "c1"[\s\S]*harness_read_child/)
  assert.equal(said('@Quill and @Atlas, compare notes'), '', 'both got the message')
  assert.equal(said('thanks @Quill and @Old'), '')
})
