import assert from 'node:assert/strict'
import test from 'node:test'
import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'
import { withVisibleThinking } from './visible-thinking.js'

const call = (extra: Partial<LanguageModelV4CallOptions> = {}): LanguageModelV4CallOptions => ({ prompt: [], ...extra })
const summarized = { thinking: { type: 'adaptive', display: 'summarized' } }

test('models that always think are asked to show it', () => {
  for (const id of ['anthropic/claude-opus-5.5', 'claude-sonnet-5-6', 'byok/connection/claude-haiku-5-5', 'us.anthropic.claude-fable-5-1']) {
    assert.deepEqual(withVisibleThinking(id, call()).providerOptions?.anthropic, summarized, id)
  }
  assert.deepEqual(withVisibleThinking('google/gemini-3.8-flash', call()).providerOptions?.google, { thinkingConfig: { includeThoughts: true } })
})

test('thinking is never turned on, or forced when a call turned it off', () => {
  const opus = 'anthropic/claude-opus-4.7'
  assert.equal(withVisibleThinking(opus, call()).providerOptions, undefined)
  assert.deepEqual(withVisibleThinking(opus, call({ reasoning: 'high' })).providerOptions?.anthropic, summarized)
  for (const id of [opus, 'anthropic/claude-opus-5.5', 'google/gemini-4-argon']) {
    assert.equal(withVisibleThinking(id, call({ reasoning: 'none' })).providerOptions, undefined, id)
  }
  for (const id of ['anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5', 'openai/gpt-6.1-sol', 'google/gemma-4-26b-a4b-it']) {
    assert.equal(withVisibleThinking(id, call({ reasoning: 'high' })).providerOptions, undefined, id)
  }
})

test('options a call already set are kept', () => {
  const cached = { anthropic: { cacheControl: { type: 'ephemeral' } } }
  assert.deepEqual(withVisibleThinking('anthropic/claude-opus-5.5', call({ providerOptions: cached })).providerOptions?.anthropic,
    { ...cached.anthropic, ...summarized })
  const own = call({ providerOptions: { anthropic: { thinking: { type: 'adaptive' } } } })
  assert.equal(withVisibleThinking('anthropic/claude-opus-5.5', own), own)
})
