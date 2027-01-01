import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAssistantVisualSegments, type AssistantVisualBlock } from '@overlay/chat-core'
import { liveSegments, thinkingIndex } from './liveSegments'

const thought = (key: string, text = key): AssistantVisualBlock => ({ kind: 'reasoning', key, text, state: 'streaming' })
const call = (key: string) => ({ kind: 'tool', key, name: 'web_search', state: 'output-available' }) as AssistantVisualBlock
const live = (...blocks: AssistantVisualBlock[]) => liveSegments(buildAssistantVisualSegments(blocks))

test('thinking after a tool call is its own live step', () => {
  const segments = live(thought('a'), call('1'), call('2'), thought('b'))
  assert.deepEqual(segments.map((segment) => `${segment.kind}:${segment.originIndex}`), ['reasoning:0', 'tools:1', 'reasoning:3'])
  assert.equal(thinkingIndex(segments), 2)
})

test('earlier steps keep their place when the next tool starts', () => {
  const segments = live(thought('a'), call('1'), call('2'), thought('b'), call('3'))
  assert.deepEqual(segments.map((segment) => `${segment.kind}:${segment.originIndex}`), ['reasoning:0', 'tools:1', 'reasoning:3', 'tools:4'])
  assert.equal(thinkingIndex(segments), -1)
})

test('empty thinking and a started answer show no live thinking', () => {
  assert.equal(thinkingIndex(live(thought('a', ' '))), -1)
  assert.equal(thinkingIndex(live(thought('a'), { kind: 'text', text: 'Hi' } as AssistantVisualBlock)), -1)
})
