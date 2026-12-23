import assert from 'node:assert/strict'
import test from 'node:test'
import type { AssistantVisualBlock } from '@overlay/chat-core'
import { delayAfter, pacedBlocks } from './reply-pace'

const text: AssistantVisualBlock = { kind: 'text', text: 'Hello' }
const tool = (key: string, state: string): AssistantVisualBlock => ({ kind: 'tool', key, name: 'get_note', state, toolOutput: { ok: true } })

test('what follows text waits for its last word', () => {
  assert.equal(delayAfter(text, true, []), null)
  assert.equal(delayAfter(text, false, []), 0)
  assert.equal(delayAfter(undefined, false, []), 0)
})

test('steps take turns, and a finished one gets time to draw its check', () => {
  const running = delayAfter(tool('a', 'input-available'), false, [])!
  const done = delayAfter(tool('a', 'output-available'), false, [])!
  assert.ok(running > 0 && done > running)
  assert.equal(delayAfter(tool('a', 'output-available'), false, ['a']), running, 'it still reads as running')
})

test('only what has had its turn shows, and a fast step reads as working first', () => {
  const blocks = [text, tool('a', 'output-available'), tool('b', 'output-available')]
  const shown = pacedBlocks(blocks, 2, ['a'])
  assert.equal(shown.length, 2)
  assert.deepEqual(shown[1], { kind: 'tool', key: 'a', name: 'get_note', state: 'input-available', toolOutput: undefined })
  assert.equal(pacedBlocks(blocks, 3, []), blocks, 'nothing is copied when nothing is held back')
  const failed = [tool('a', 'output-error')]
  assert.equal(pacedBlocks(failed, 1, ['a']), failed, 'a failure is never hidden')
})
