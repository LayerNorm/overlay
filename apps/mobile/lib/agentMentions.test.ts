import assert from 'node:assert/strict'
import test from 'node:test'
import { insertMention, mentionedAgents, trailingMention } from './agentMentions'

test('the @name being typed is read only at the end of the message', () => {
  assert.equal(trailingMention('ask @Ma'), 'Ma')
  assert.equal(trailingMention('@'), '')
  assert.equal(trailingMention('ask @Mail Agent about it'), null)
  assert.equal(trailingMention('me@example'), null)
})

test('picking an agent writes its full name, and sending finds every agent named', () => {
  assert.equal(insertMention('ask @ma', 'Mail Agent'), 'ask @Mail Agent ')
  const candidates = [
    { principalId: 'p-mail', agent: { name: 'Mail Agent' }, inThread: false },
    { principalId: 'p-chief', agent: { name: 'Chief' }, inThread: true },
  ]
  assert.deepEqual(mentionedAgents('@Mail Agent and @Chief, look', candidates).map((item) => item.principalId), ['p-mail', 'p-chief'])
  assert.deepEqual(mentionedAgents('no one', candidates), [])
})
