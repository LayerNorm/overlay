import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeLiveTrace, mergeTrace, readPublicTrace } from './public-trace'

function stream(records: unknown[]) {
  const bytes = new TextEncoder().encode(records.map(record => JSON.stringify(record)).join('\n') + '\n')
  return new Response(new ReadableStream({ start(controller) {
    for (let index = 0; index < bytes.length; index += 37) controller.enqueue(bytes.slice(index, index + 37))
    controller.close()
  } }))
}

test('loads more than eighty parts across fragmented UTF-8 chunks without repeating the final answer', async () => {
  const parts = Array.from({ length: 96 }, (_, index) => ({ type: 'text', text: `Update ${index} 界` }))
  const result = await readPublicTrace(stream([
    { type: 'step', sequence: 1, persistence: { content: '', parts } },
    { type: 'done', legacy: true, earlier: 4, resultSummary: 'Update 95 界' },
  ]))
  assert.deepEqual(result, { parts, legacy: true, earlier: 4 })
  const withSummary = await readPublicTrace(stream([
    { type: 'step', sequence: 1, persistence: { content: '', parts } },
    { type: 'done', legacy: false, resultSummary: 'Final answer.' },
  ]))
  assert.equal(withSummary?.parts.length, 97)
  assert.deepEqual(withSummary?.parts.at(-1), { type: 'text', text: 'Final answer.' })
})

test('does not replace the existing response with an interrupted or invalid trace', async () => {
  const step = { type: 'step', sequence: 1, persistence: { content: 'partial', parts: [] } }
  await assert.rejects(readPublicTrace(stream([step])))
  await assert.rejects(readPublicTrace(stream([step, step, { type: 'done' }])))
  await assert.rejects(readPublicTrace(stream([{ type: 'error' }])))
  assert.equal(await readPublicTrace(new Response(null, { status: 404 })), null)
})

const tool = (id: string, toolInput: unknown = {}) => ({ type: 'tool-invocation', toolInvocation: { toolCallId: id, toolName: 'x', toolInput } })
const says = (text: string) => ({ type: 'text', text })
const omitted = { type: 'text', text: '[4 additional assistant parts omitted for storage]', storageOmittedParts: 4 }

test('loaded steps replace their saved copies, and earlier ones go above them without repeats', () => {
  const trace = [says('one'), tool('a'), says('two'), tool('b'), says('three'), tool('c', { path: 'full' }), says('answer')]
  const saved = [omitted, says('two'), tool('b'), says('three'), tool('c', { truncated: true }), says('answer')]

  assert.deepEqual(mergeTrace(saved, [says('answer')], false), { parts: saved, reachedSaved: false })
  const newest = mergeTrace(saved, trace.slice(4), false)
  assert.deepEqual(newest, { parts: [omitted, says('two'), tool('b'), ...trace.slice(4)], reachedSaved: false })
  // The first saved step is covered, so what is left out is earlier than everything on screen.
  assert.deepEqual(mergeTrace(saved, trace.slice(2), false), { parts: trace.slice(2), reachedSaved: true })
  assert.deepEqual(mergeTrace(saved, trace.slice(1), false), { parts: trace.slice(1), reachedSaved: true })
  assert.deepEqual(mergeTrace(saved, trace, true), { parts: trace, reachedSaved: true })
  assert.deepEqual(mergeTrace(saved, [], true), { parts: saved, reachedSaved: false })
})

test('a running reply shows the stored steps, then its newer live steps once each', () => {
  const stored = [says('one'), tool('a'), says('two'), tool('b'), says('after b')]
  const live = [omitted, tool('b'), says('after b'), tool('c'), says('working on c')]
  assert.deepEqual(mergeLiveTrace(live, stored, true),
    { parts: [...stored, tool('c'), says('working on c')], reachedSaved: true, stale: false })
  // Once the live reply has moved past everything loaded, the steps load again.
  assert.equal(mergeLiveTrace([omitted, tool('d')], stored, true).stale, true)
  assert.equal(mergeLiveTrace([says('no calls yet')], [says('one')], true).stale, false)
})
