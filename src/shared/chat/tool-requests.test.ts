import assert from 'node:assert/strict'
import test from 'node:test'
import { agentToolRequestsPrompt, normalizeChatToolRequestIds } from './tool-requests'

test('only known tool requests are kept, once each', () => {
  assert.deepEqual(normalizeChatToolRequestIds(['media', 'web_search', 'media', 'computer_exec', 7]), ['media', 'web_search'])
  assert.deepEqual(normalizeChatToolRequestIds('media'), [])
})

test('an agent is told what was chosen, and nothing when nothing was', () => {
  assert.equal(agentToolRequestsPrompt([]), '')
  assert.equal(agentToolRequestsPrompt(['memory']), '')
  const prompt = agentToolRequestsPrompt(['web_search', 'browser'])
  assert.match(prompt, /Use them if you have them/)
  assert.match(prompt, /web_search or deep_search/)
  assert.match(prompt, /computer_browser/)
  assert.doesNotMatch(prompt, /Generate media/)
})
