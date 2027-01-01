import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatModel } from '@/shared/ai/gateway/model-types'
import { agentsToSwitch, ownModelInstead, providerOfKey } from './connected-ai'

const models = [{ id: 'byok/c1/gpt-5', name: 'GPT-5', provider: 'openai' }] as unknown as ChatModel[]
const agent = (id: string, modelId: string, canEdit = true) => ({ id, name: id, instructions: '', modelId, canEdit })

test('connecting an AI switches the agent it was for, and on Free the others still on Overlay’s models', () => {
  const agents = [agent('asked', 'byok/c0/old'), agent('hosted', 'overlay-model'), agent('own', 'byok/c0/mine'), agent('locked', 'overlay-model', false)]
  const ids = (others: boolean) => agentsToSwitch(agents, models, { agentId: 'asked', others }).map(({ id }) => id)
  assert.deepEqual(ids(true), ['asked', 'hosted'])
  assert.deepEqual(ids(false), ['asked'])
  assert.deepEqual(agentsToSwitch(agents, [], { agentId: 'asked', others: true }), [])
})

test('on Free, work set to one of Overlay’s models runs on the person’s own AI', () => {
  const mine = [
    { id: 'byok/c1/gpt-6.1-sol', name: 'GPT 6.1 Sol', provider: 'openai' },
    { id: 'byok/c2/claude-sonnet-5-6', name: 'Claude Sonnet 5.6', provider: 'anthropic' },
  ] as unknown as ChatModel[]
  assert.equal(ownModelInstead('deepseek/deepseek-v4-flash', mine, null)?.id, 'byok/c1/gpt-6.1-sol')
  assert.equal(ownModelInstead('deepseek/deepseek-v4-flash', mine, 'byok/c2/claude-sonnet-5-6')?.id, 'byok/c2/claude-sonnet-5-6')
  // A disconnected choice falls back to what is still connected, and their own model is never swapped.
  assert.equal(ownModelInstead('deepseek/deepseek-v4-flash', mine, 'byok/gone/x')?.id, 'byok/c1/gpt-6.1-sol')
  assert.equal(ownModelInstead('byok/c2/claude-sonnet-5-6', mine, null), null)
  assert.equal(ownModelInstead('deepseek/deepseek-v4-flash', [], null), null)
})

test('a pasted key says whose it is', () => {
  assert.deepEqual([' sk-ant-x', 'sk-or-x', 'AIzax', 'sk-proj-x', 'hello'].map(providerOfKey), ['anthropic', 'openrouter', 'google', 'openai', null])
})
