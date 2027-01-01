import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isLocalAgentThreadId, isLocalAutomationThreadId, isLocalChatId, isPrivateThreadId, localAutomationThreadId, newLocalChatId, newPrivateThreadId,
} from './private-threads'

test('a thread on a computer says by its id whether it is a chat, an automation or an agent’s', () => {
  const kinds = (id: string) => [isLocalAgentThreadId(id), isLocalChatId(id), isLocalAutomationThreadId(id)]
  const automation = localAutomationThreadId('jd7f3k9x2m4q8w1z5v6b0n3c7h9r2t4p')
  assert.deepEqual(kinds(newPrivateThreadId()), [true, false, false])
  assert.deepEqual(kinds(newLocalChatId()), [false, true, false])
  assert.deepEqual(kinds(automation), [false, false, true])
  assert.ok(isPrivateThreadId(automation))
  assert.deepEqual(kinds('jd7f3k9x2m4q8w1z5v6b0n3c7h9r2t4p'), [false, false, false])
})
