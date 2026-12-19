import assert from 'node:assert/strict'
import test from 'node:test'
import { insertMention, mentionedAgents, trailingMention } from './agentMentions'

test('the @name being typed is read only at the end of the message', () => {
  assert.equal(trailingMention('ask @Ma'), 'Ma')
  assert.equal(trailingMention('@'), '')
  assert.equal(trailingMention('ask @Mail Agent about it'), null)
  assert.equal(trailingMention('me@example'), null)
})

test('picking an agent writes its full name, and sending keeps only picked agents still named', () => {
  assert.equal(insertMention('ask @ma', 'Mail Agent'), 'ask @Mail Agent ')
  const picked = [
    { principalId: 'p-mail', agent: { name: 'Mail Agent' }, inThread: false },
    { principalId: 'p-chief', agent: { name: 'Chief' }, inThread: true },
  ]
  assert.deepEqual(mentionedAgents('@Mail Agent and @Chief, look', picked).map((item) => item.principalId), ['p-mail', 'p-chief'])
  assert.deepEqual(mentionedAgents('no one', picked), [])
  // A picked agent removed from the text is dropped; a longer word starting with its name is not it.
  assert.deepEqual(mentionedAgents('@Chiefs and @Mail Agent', picked).map((item) => item.principalId), ['p-mail'])
})

test('an agent whose name is a prefix of a picked one is never brought in', () => {
  const mail = { principalId: 'p-mail', agent: { name: 'Mail' }, inThread: false }
  const mailAgent = { principalId: 'p-mail-agent', agent: { name: 'Mail Agent' }, inThread: false }
  assert.deepEqual(mentionedAgents('@Mail Agent please', [mailAgent]).map((item) => item.principalId), ['p-mail-agent'])
  assert.deepEqual(mentionedAgents('@Mail Agent please', [mail]).map((item) => item.principalId), ['p-mail'])
  assert.deepEqual(mentionedAgents('write to me@Mail.com', [mail]), [])
})
