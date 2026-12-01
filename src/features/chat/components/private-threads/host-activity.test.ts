import assert from 'node:assert/strict'
import test from 'node:test'
import { describeToolCall } from '@overlay/chat-core'
import type { LocalThreadToolCall } from '@overlay/desktop-bridge'
import { fileEdit } from '../../../../../packages/overlay-agent-host/src/private-threads-messages'
import { mergeNewestCalls, toolCallBlock, withLiveCalls } from '@/components/desktop/private-thread-activity'

test('the Agent Host counts edited lines exactly as tool rows do', () => {
  const inputs = [{}, { path: '/a.ts' }, { path: ' /a.ts ', contents: 'one\ntwo\n' }, { path: '/a.ts', contents: 'one\ntwo' }, { path: '/a.ts', contents: '' }, { path: '' }]
  const outputs = [
    undefined, {}, { created: true }, { created: false }, { linesAdded: 3, linesRemoved: 1 }, { linesAdded: 3 },
    { success: false, created: true }, { success: false, linesAdded: 1, linesRemoved: 1 }, { error: 'x', message: 'y' },
  ]
  for (const name of ['computer_write_file', 'computer_edit_file', 'computer_read_file', 'computer_exec']) {
    for (const input of inputs) for (const output of outputs) {
      const row = describeToolCall(name, input, output, 'complete')
      const path = row?.title ?? row?.target
      const shown = row && path && (row.added !== undefined || row.removed !== undefined)
        ? { path, added: row.added ?? 0, removed: row.removed ?? 0 } : null
      const counted = fileEdit({ type: `tool-${name}`, toolCallId: 'c', state: 'output-available', input, output })
      assert.deepEqual(counted, shown, JSON.stringify({ name, input, output }))
    }
  }
})

const call = (messageId: string, n: number, state = 'output-available'): LocalThreadToolCall =>
  ({ messageId, toolCallId: `c${n}`, name: 'computer_exec', state, input: { command: `${n}` } })

test('a fresh page joins the older calls it overlaps, and replaces them when it does not', () => {
  const loaded = { calls: [1, 2, 3, 4].map(n => call('a1', n)), older: '0:1' }
  const newest = { calls: [call('a1', 3), call('a1', 4, 'output-error'), call('a1', 5)], older: '0:3' }
  const merged = mergeNewestCalls(loaded, newest)
  assert.deepEqual([merged.calls.map(({ toolCallId }) => toolCallId), merged.calls[3]!.state, merged.older], [['c1', 'c2', 'c3', 'c4', 'c5'], 'output-error', '0:1'])
  const far = { calls: [call('a9', 90)], older: '9:0' }
  assert.equal(mergeNewestCalls(loaded, far), far)
  assert.equal(mergeNewestCalls({ calls: [], older: null }, newest), newest)
})

test('the reply on screen adds only its unsaved calls and updates saved ones, even when providers repeat ids', () => {
  const part = (n: number, state: string) => ({ type: 'tool-computer_exec', toolCallId: `c${n}`, state, input: {} })
  const saved = [call('a1', 1), call('a2', 1), call('a2', 2, 'approval-requested')].map(toolCallBlock)
  const { calls, added } = withLiveCalls(saved, { id: 'a2', parts: [part(1, 'output-available'), part(2, 'approval-responded'), part(3, 'input-available')] })
  assert.deepEqual(calls.map(({ key, state }) => `${key} ${state}`), [
    'a1:c1 output-available', 'a2:c1 output-available', 'a2:c2 approval-responded', 'a2:c3 input-available',
  ])
  assert.equal(added, 1)
  assert.deepEqual(withLiveCalls(saved, null), { calls: saved, added: 0 })
  assert.equal(withLiveCalls(saved, { id: 'a3', parts: [part(1, 'input-available')] }).added, 1)
})
