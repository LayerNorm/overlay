import assert from 'node:assert/strict'
import test from 'node:test'
import { directRequestAt, markDirectRequest } from './direct-request'

const person = { userId: 'user-1', principalId: 'principal-1' }
const sent = {
  userId: 'user-1', role: 'user' as const, authorKind: 'human' as const, authorPrincipalId: 'principal-1',
  sentDirectly: true, createdAt: 1_000,
}

test('only a message the person provably sent themselves counts', () => {
  assert.equal(directRequestAt(sent, person), 1_000)
  // An automation, a Work task, Slack, an outside app, an API key and a copied message are all saved like this.
  const { sentDirectly: _mark, ...asThePerson } = sent
  assert.equal(directRequestAt(asThePerson, person), undefined)
  for (const other of [
    undefined, { ...sent, sentDirectly: false }, { ...sent, authorKind: 'agent' as const, authorPrincipalId: 'agent-1' },
    { ...sent, authorKind: undefined }, { ...sent, userId: 'user-2' }, { ...sent, userId: undefined },
    { ...sent, authorPrincipalId: 'principal-2' }, { ...sent, role: 'assistant' as const },
    { ...sent, importedAuthorName: 'Someone in Slack' }, { ...sent, deletedAt: 2_000 },
  ]) assert.equal(directRequestAt(other, person), undefined, JSON.stringify(other))
})

test('only a signed-in session marks a message, and a missing Convex function never fails the send', async () => {
  let marks = 0
  const send = (authType: 'session' | 'api-key' | 'service' | 'access-token', role: 'user' | 'assistant' = 'user') =>
    markDirectRequest({ authType, role, mark: async () => { marks++; return true }, onError: assert.fail })
  await send('session')
  assert.equal(marks, 1)
  await send('session', 'assistant')
  for (const authType of ['api-key', 'service', 'access-token'] as const) await send(authType)
  assert.equal(marks, 1)

  const errors: unknown[] = []
  await markDirectRequest({ authType: 'session', role: 'user', onError: (error) => errors.push(error),
    mark: async () => { throw new Error('Could not find public function for collaboration/directMessages:markSentDirectly') } })
  assert.equal(errors.length, 1)
})
