import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import { privateReplyStatus } from './private-reply-status'

const call = { type: 'dynamic-tool', toolName: 'create_agent', toolCallId: 'c1', input: {} }
const approval = { ...call, state: 'approval-requested', approval: { id: 'a1' } }
function status(parts: unknown[], streaming = false, latest = true) {
  return privateReplyStatus(parts as UIMessage['parts'], latest, streaming)
}

test('a decision replaces the running tool even before the stream closes', () => {
  for (const streaming of [true, false]) {
    const view = status([approval], streaming)
    assert.equal(view.working, false)
    assert.equal(view.waiting, true)
    assert.equal(view.pending.length, 1)
    assert.deepEqual(view.blocks, [])
    assert.deepEqual(view.errors, [])
  }
})

test('a superseded approval cannot spin or offer a stale decision', () => {
  const view = status([approval], false, false)
  assert.deepEqual(view.pending, [])
  assert.deepEqual(view.blocks, [])
  assert.match(view.errors[0]!, /no recorded approval/)
})

test('only an active tool can spin and an interrupted tool does not imply it is safe to retry', () => {
  const parts = [{ ...call, state: 'input-available' }]
  const live = status(parts, true)
  assert.equal(live.working, true)
  assert.equal(live.blocks[0]?.kind, 'tool')
  assert.deepEqual(live.errors, [])
  const stopped = status(parts)
  assert.equal(stopped.working, false)
  assert.deepEqual(stopped.blocks, [])
  assert.match(stopped.errors[0]!, /Create Agent stopped before returning a result/)
})

test('denials and tool errors remain visible outside collapsed work without marking successful calls failed', () => {
  const failed = status([{ ...call, state: 'output-error', errorText: 'Connection lost.' }])
  assert.deepEqual(failed.errors, ['Create Agent failed. Connection lost.'])
  assert.deepEqual(failed.blocks, [])
  assert.match(status([{ ...call, state: 'output-denied' }]).errors[0]!, /not approved/)
  const success = status([{ ...call, state: 'output-available', output: { success: true } }])
  assert.deepEqual(success.errors, [])
  assert.equal(success.blocks[0]?.kind, 'tool')
})

test('old unavailable tool errors offer a retry without listing private tools', () => {
  const view = status([{ ...call, state: 'output-error', toolName: 'image_generation', providerExecuted: true,
    errorText: "Model tried to call unavailable tool 'image_generation'. Available tools: private_tools" }])
  assert.match(view.errors[0]!, /generate_image/)
  assert.doesNotMatch(JSON.stringify(view), /private_tools/)
})
