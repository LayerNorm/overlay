import assert from 'node:assert/strict'
import test from 'node:test'
import { askedAgents, placeRepliesAfterQuestions, silentlyWaiting } from './asked-in-thread'

const row = (id: string, turnId: string, status = 'completed', askedInTurnId?: string) => ({
  id, turnId, status, authorKind: id === 'me' ? 'human' : 'agent', authorPrincipalId: turnId.split('_')[2] ?? 'quill', content: '@Atlas hi',
  ...(askedInTurnId ? { parts: [{ type: 'data-agent-lineage', data: { askedInTurnId } }] } : {}),
}) as never as Parameters<typeof placeRepliesAfterQuestions>[0][number]
const ids = (rows: Array<{ id: string }>) => rows.map(({ id }) => id)

test('the final answer follows the question and its reply, also when the asked agent asks in turn', () => {
  const me = row('me', 'human_1')
  const quill = row('quill', 'agent_me_quill')
  const q1 = row('q1', 'post_1', 'completed', 'agent_me_quill')
  const atlas = row('atlas', 'agent_q1_atlas')
  const later = row('later', 'human_2')
  assert.deepEqual(ids(placeRepliesAfterQuestions([me, quill, q1, atlas, later])), ['me', 'q1', 'atlas', 'quill', 'later'])
  const q2 = row('q2', 'post_2', 'completed', 'agent_q1_atlas')
  const ledger = row('ledger', 'agent_q2_ledger')
  assert.deepEqual(ids(placeRepliesAfterQuestions([me, quill, q1, atlas, q2, ledger])), ['me', 'q1', 'q2', 'ledger', 'atlas', 'quill'])
  const plain = [me, quill]
  assert.equal(placeRepliesAfterQuestions(plain), plain)
})

test('a question says who it waits for, then that they replied', () => {
  const state = (rows: Array<ReturnType<typeof row>>) => askedAgents(rows, () => 'Atlas', () => ['Atlas']).get('q1')
  const question = row('q1', 'post_1', 'completed', 'agent_me_quill')
  const asking = row('quill', 'agent_me_quill', 'generating')
  assert.deepEqual(state([asking, question]), [{ name: 'Atlas', state: 'waiting' }])
  assert.deepEqual(state([asking, question, row('a', 'agent_q1_atlas')]), [{ name: 'Atlas', state: 'replied' }])
  assert.deepEqual(state([asking, question, row('a', 'agent_q1_atlas', 'error')]), [{ name: 'Atlas', state: 'failed' }])
  assert.equal(state([question]), undefined)
})

test('a reply that only waits for another agent is not a row of its own until it says something', () => {
  const question = row('q1', 'post_1', 'completed', 'agent_me_quill')
  const hidden = (asking: ReturnType<typeof row>, answers: Array<ReturnType<typeof row>> = []) => {
    const rows = [asking, question, ...answers]
    return [...silentlyWaiting(rows, askedAgents(rows, () => 'Atlas', () => ['Atlas']))]
  }
  const asking = row('quill', 'agent_me_quill', 'generating')
  assert.deepEqual(hidden(asking), ['quill'])
  assert.deepEqual(hidden({ ...asking, parts: [{ type: 'text', text: 'One moment.' }] }), [])
  assert.deepEqual(hidden(asking, [row('a', 'agent_q1_atlas')]), [])
})
