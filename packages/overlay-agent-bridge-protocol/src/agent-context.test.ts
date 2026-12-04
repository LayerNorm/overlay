import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateContextTokens, fitHarnessSummary, MAX_HARNESS_SUMMARY_CHARS, newestHarnessHistory, type CompactableMessage } from './index.js'

test('a summary within its target is kept as written', () => {
  assert.equal(fitHarnessSummary('Short and useful.', 100), 'Short and useful.')
})

test('a summary that runs long is cut at a paragraph that fits instead of being thrown away', () => {
  const paragraph = 'The run compared each record and kept the totals. '.repeat(20)
  const summary = Array.from({ length: 12 }, (_, index) => `Section ${index}. ${paragraph}`).join('\n\n')
  const fitted = fitHarnessSummary(summary, 2_000)
  assert.ok(fitted.startsWith('Section 0.'))
  assert.ok(fitted.endsWith('[Summary shortened to fit.]'))
  assert.ok(estimateContextTokens(fitted) <= 2_000 && fitted.length <= MAX_HARNESS_SUMMARY_CHARS)
  assert.equal(fitHarnessSummary('x'.repeat(100), 5), '')
})

const user = (text: string): CompactableMessage => ({ role: 'user', content: [{ type: 'text', text }] })
const call = (id: string): CompactableMessage => ({ role: 'assistant', content: [{ type: 'tool-call', toolCallId: id, toolName: 'run_api', input: {} }] })
const result = (id: string, size: number): CompactableMessage => ({
  role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: 'run_api', output: { type: 'text', value: 'r'.repeat(size) } }],
})
const note = (dropped: number) => user(`[${dropped} left out]`)

test('without a summary, the newest whole tool exchanges that fit are kept after the request', () => {
  const history = [user('Find the leads'), call('a'), result('a', 40_000), call('b'), result('b', 400), call('c'), result('c', 400)]
  const kept = newestHarnessHistory(history, 2_000, estimateContextTokens, note)
  assert.ok(kept)
  assert.deepEqual(kept.map(message => message.role), ['user', 'user', 'assistant', 'tool', 'assistant', 'tool'])
  assert.equal(kept[0], history[0])
  assert.deepEqual(kept[1], note(2))
  // A result is never kept without its call.
  assert.equal((kept[2].content[0] as { toolCallId: string }).toolCallId, 'b')
})

test('null when even the newest exchange is too big', () => {
  assert.equal(newestHarnessHistory([user('Go'), call('a'), result('a', 40_000)], 1_000, estimateContextTokens, note), null)
})
