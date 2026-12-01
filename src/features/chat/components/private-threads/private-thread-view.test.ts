import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import {
  createAnswerContinuation, pendingPrivateApprovals, pendingPrivateQuestions, privateApprovalMode, privateReplyAnswered,
  privateThreadRows, privateTranscript, waitsForPerson, withUnsavedAsk,
} from './private-thread-view'

const user = (id: string): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text: id }] })
const agent = (id: string, parts: unknown[] = []): UIMessage => ({ id, role: 'assistant', parts: parts as UIMessage['parts'] })

test('only an Overlay agent saved as Auto runs without asking', () => {
  assert.equal(privateApprovalMode({ harness: 'overlay', permissionMode: 'auto' }), 'auto')
  for (const value of [
    { harness: 'overlay', permissionMode: 'ask' }, { harness: 'overlay' }, { permissionMode: 'auto' },
    { harness: 'claude-code', permissionMode: 'auto' }, { harness: 'overlay', permissionMode: 'Auto' },
  ]) assert.equal(privateApprovalMode(value), 'ask')
})

test('choosing Ask applies before it is saved, and Auto only once saved', () => {
  const mode = (saved: string, dirty: boolean, draft: 'ask' | 'auto') =>
    privateApprovalMode(withUnsavedAsk({ harness: 'overlay', permissionMode: saved }, { dirty, permissionMode: draft }))
  assert.equal(mode('auto', true, 'ask'), 'ask')
  assert.equal(mode('ask', true, 'auto'), 'ask')
  assert.equal(mode('auto', false, 'auto'), 'auto')
  // Before the panel's form has loaded it reads Ask but is not dirty, so the saved setting stands.
  assert.equal(mode('auto', false, 'ask'), 'auto')
})

test('a sent message has its reply row at once, and the real reply takes it over', () => {
  const waiting = privateThreadRows([user('u1')], true)
  assert.deepEqual(waiting.map(({ message }) => message.role), ['user', 'assistant'])
  assert.deepEqual(waiting[1]!.message.parts, [])
  const replied = privateThreadRows([user('u1'), agent('a1')], true)
  assert.equal(replied.length, 2)
  assert.equal(replied[1]!.key, waiting[1]!.key)
  assert.equal(replied[1]!.message.id, 'a1')
})

test('no reply row is added when nothing runs or a reply continues', () => {
  assert.equal(privateThreadRows([user('u1')], false).length, 1)
  assert.equal(privateThreadRows([], true).length, 0)
  const rows = privateThreadRows([user('u1'), agent('a1'), agent('a2')], true)
  assert.equal(new Set(rows.map(({ key }) => key)).size, 3)
})

test('only approvals still waiting are asked', () => {
  assert.deepEqual(pendingPrivateApprovals(agent('a1', [
    { type: 'text', text: 'x' },
    { type: 'tool-computer_exec', state: 'approval-requested', input: { command: 'ls' }, approval: { id: 'ap1' } },
    { type: 'tool-computer_exec', state: 'approval-responded', input: {}, approval: { id: 'ap2', approved: true } },
  ])), [{ id: 'ap1', toolName: 'computer_exec', input: { command: 'ls' } }])
})

test('the panel reads the last running reply as still working', () => {
  const messages = [user('u1'), agent('a1'), user('u2'), agent('a2')]
  assert.deepEqual(privateTranscript(messages, true).map(({ status }) => status), ['completed', 'completed', 'completed', 'generating'])
  assert.deepEqual(privateTranscript(messages, false).map(({ authorKind }) => authorKind), ['human', 'agent', 'human', 'agent'])
})

test('the panel marks only the latest reply as waiting for approval', () => {
  const asks = (id: string) => agent(id, [{
    type: 'tool-computer_exec', toolCallId: `call-${id}`, state: 'approval-requested', input: { command: 'ls' }, approval: { id },
  }])
  const waiting = (messages: UIMessage[]) => privateTranscript(messages, false).map((message) => message.waiting === true)
  assert.deepEqual(waiting([user('u1'), asks('a1')]), [false, true])
  // An approval a newer message passed by can't be answered.
  assert.deepEqual(waiting([user('u1'), asks('a1'), user('u2'), asks('a2')]), [false, false, false, true])
  assert.deepEqual(waiting([user('u1'), asks('a1'), user('u2')]), [false, false, false])
})

const step = { type: 'step-start' }
const asked = { type: 'tool-harness_report_blocker', toolCallId: 'q', state: 'input-available', input: { questions: [{ prompt: 'Which account?' }] } }
const answered = { ...asked, state: 'output-available', output: { answer: 'Team' } }
const approval = { type: 'tool-computer_exec', toolCallId: 'x', state: 'approval-requested', input: {}, approval: { id: 'ap' } }
const approved = { ...approval, state: 'approval-responded', approval: { id: 'ap', approved: true } }

test('only unanswered questions are shown', () => {
  assert.deepEqual(pendingPrivateQuestions(agent('a', [asked])), [{ toolCallId: 'q', questions: [{ prompt: 'Which account?' }] }])
  for (const part of [answered, { ...asked, state: 'input-streaming' }, { ...asked, input: {} }, { ...asked, state: 'output-error' }]) {
    assert.deepEqual(pendingPrivateQuestions(agent('a', [part])), [])
  }
})

test('a reply continues only when every question and approval in its last step is answered', () => {
  const ready = (...parts: unknown[]) => privateReplyAnswered({ messages: [user('u'), agent('a', [step, ...parts])] })
  assert.equal(ready(answered), true)
  assert.equal(ready(approved), true)
  assert.equal(ready(answered, approved), true)
  assert.equal(ready(answered, approval), false)
  assert.equal(ready(asked, approved), false)
  // A reply paused at the step limit has finished tools but no answer, so it must not start itself again.
  assert.equal(ready({ type: 'tool-computer_exec', toolCallId: 'y', state: 'output-available' }), false)
  assert.equal(ready(answered, step, { type: 'text', text: 'done' }), false)
  assert.equal(privateReplyAnswered({ messages: [agent('a', [step, answered]), user('u')] }), false)
})

test('answers continue a reply once, so a stopped turn does not restart', () => {
  const { answered: answer, shouldContinue } = createAnswerContinuation()
  const messages = [user('u'), agent('a', [step, answered])]
  assert.equal(shouldContinue({ messages }), false)
  answer()
  assert.equal(shouldContinue({ messages: [user('u'), agent('a', [step, answered, approval])] }), false)
  assert.equal(shouldContinue({ messages }), true)
  assert.equal(shouldContinue({ messages }), false)
})

test('the transcript for Progress carries the newest plan, and whether it waits for the person', () => {
  const plan = (status: string) => ({
    type: 'tool-harness_update_step', toolCallId: status, state: 'output-available', output: { plan: [{ id: 's', title: 'Ship', status }] },
  })
  const read = (parts: unknown[], running = false) => privateTranscript([user('u'), agent('a', parts)], running)[1]!
  assert.deepEqual(read([plan('pending'), plan('running')]).agentPlan, [{ id: 's', title: 'Ship', status: 'running' }])
  assert.equal(read([{ ...plan('done'), output: { plan: [{ id: 's' }] } }]).agentPlan, undefined)
  assert.equal(read([plan('running'), asked]).waiting, true)
  assert.equal(read([plan('running')]).waiting, undefined)
  assert.equal(waitsForPerson(agent('a', [answered, approved])), false)
})
