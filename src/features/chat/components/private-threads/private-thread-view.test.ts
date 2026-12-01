import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import { pendingPrivateApprovals, privateApprovalMode, privateThreadRows, privateTranscript, withUnsavedAsk } from './private-thread-view'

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

test('the panel keeps only the latest reply open while it waits for approval', () => {
  const asks = (id: string) => agent(id, [{
    type: 'tool-computer_exec', toolCallId: `call-${id}`, state: 'approval-requested', input: { command: 'ls' }, approval: { id },
  }])
  const statuses = (messages: UIMessage[]) => privateTranscript(messages, false).map(({ status }) => status)
  assert.deepEqual(statuses([user('u1'), asks('a1')]), ['completed', 'generating'])
  // An approval a newer message passed by can't be answered, so its reply is closed.
  assert.deepEqual(statuses([user('u1'), asks('a1'), user('u2'), asks('a2')]), ['completed', 'completed', 'completed', 'generating'])
  assert.deepEqual(statuses([user('u1'), asks('a1'), user('u2')]), ['completed', 'completed', 'completed'])
})
