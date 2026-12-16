import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAssistantPersistenceFromSteps } from '@/shared/chat/persist-assistant-turn'
import { normalizeTranscriptAssistantParts } from '@overlay/chat-core'
import { completedReply } from './reply-suggestions'

const suggestions = ['Compare the two bids for phase 2.', '¿Qué falta para firmar?']
const answer = { type: 'text', text: 'Here is the analysis.', providerMetadata: { overlay: { followUps: suggestions } } }
const step = { content: [answer], text: answer.text, toolCalls: [], toolResults: [], finishReason: 'stop' }

test('stored and local replies use exactly the prompts supplied by the model, without rendering them as text', () => {
  const saved = buildAssistantPersistenceFromSteps([step as never], '')
  assert.equal(saved.content, answer.text)
  assert.deepEqual(normalizeTranscriptAssistantParts(saved.parts).blocks, [{ kind: 'text', text: answer.text }])
  const expected = { id: 'm', suggestions }
  assert.deepEqual(completedReply({ id: 'm', authorKind: 'agent', status: 'completed', parts: saved.parts }), expected)
  assert.deepEqual(completedReply({ id: 'm', role: 'assistant', parts: [answer] }), expected)
})

test('no fallback for historical replies, missing metadata, unfinished work or stale steps', () => {
  const message = { id: 'm', role: 'assistant', parts: [answer] }
  for (const status of ['generating', 'cancelled', 'error']) assert.equal(completedReply({ ...message, status }), undefined)
  assert.equal(completedReply({ ...message, role: 'user' }), undefined)
  assert.equal(completedReply({ ...message, parts: [answer, { type: 'text', text: 'I recommend checking build memory.' }] }), undefined)
  assert.equal(completedReply({ ...message, parts: [answer, { type: 'tool-invocation' }] }), undefined)
  assert.equal(completedReply({ ...message, parts: [{ type: 'overlay-follow-ups', text: 'bad JSON' }] }), undefined)
})
