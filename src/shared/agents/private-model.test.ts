import assert from 'node:assert/strict'
import test from 'node:test'
import { resolvePrivateModel, type ProviderModelList } from './private-model'

const anthropic: ProviderModelList = { provider: 'anthropic', models: [
  { id: 'claude-sonnet-4-5-20250929', name: 'Claude Sonnet 4.5' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5' },
] }
const openrouter: ProviderModelList = { provider: 'openrouter', models: [
  { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
  { id: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5' },
] }

test('the provider key runs the agent model, matching catalog ids to provider ids', () => {
  assert.deepEqual(resolvePrivateModel('anthropic/claude-sonnet-5.5', 'anthropic', [anthropic]), { provider: 'anthropic', modelId: 'claude-sonnet-5-5' })
  assert.deepEqual(resolvePrivateModel('anthropic/claude-sonnet-4.5', 'anthropic', [anthropic]), { provider: 'anthropic', modelId: 'claude-sonnet-4-5-20250929' })
  assert.deepEqual(resolvePrivateModel('claude-haiku-4-5', 'anthropic', [anthropic]), { provider: 'anthropic', modelId: 'claude-haiku-4-5-20251001' })
})

test('OpenRouter runs models whose provider has no key, or that the provider key cannot', () => {
  assert.deepEqual(resolvePrivateModel('deepseek/deepseek-v4-pro', 'deepseek', [anthropic, openrouter]), { provider: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' })
  assert.deepEqual(resolvePrivateModel('anthropic/claude-sonnet-5.5', 'anthropic', [openrouter]), { provider: 'openrouter', modelId: 'anthropic/claude-sonnet-5.5' })
})

test('Overlay’s models run the agent model when nothing on this computer can, in a paid workspace', () => {
  assert.deepEqual(resolvePrivateModel('openai/gpt-6-astra', 'openai', [anthropic], { connections: true, models: true }), { provider: 'overlay', modelId: 'openai/gpt-6-astra' })
  assert.deepEqual(resolvePrivateModel('anthropic/claude-sonnet-5.5', 'anthropic', [anthropic], { connections: true, models: true }), { provider: 'anthropic', modelId: 'claude-sonnet-5-5' })
  assert.equal(resolvePrivateModel('openai/gpt-6-astra', 'openai', [anthropic], { connections: false, models: false }), null)
})

test('no key that can run the agent model resolves to nothing', () => {
  assert.equal(resolvePrivateModel('openai/gpt-6-astra', 'openai', [anthropic]), null)
  assert.equal(resolvePrivateModel('anthropic/claude-opus-9', 'anthropic', [anthropic, openrouter]), null)
})

const connectionId = 'byok/rs7connection/claude-opus-5-5'
const opusKey: ProviderModelList = { provider: 'anthropic', models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }] }

test('an agent on a provider connection uses that connection, even when a key here has the model', () => {
  for (const id of [connectionId, 'byok/rs7connection/gpt-5.5', 'byok/rs7connection/deepseek/deepseek-v4-pro']) {
    assert.deepEqual(
      resolvePrivateModel(id, 'anthropic', [opusKey, openrouter], { connections: true, models: false }),
      { provider: 'overlay', modelId: id },
    )
  }
})

test('where connections can’t be used, a key on this computer runs the same model', () => {
  assert.deepEqual(resolvePrivateModel(connectionId, 'anthropic', [opusKey]), { provider: 'anthropic', modelId: 'claude-opus-5-5' })
  // The connection list may not have loaded yet, or the connection may have its own name.
  assert.deepEqual(resolvePrivateModel(connectionId, undefined, [opusKey]), { provider: 'anthropic', modelId: 'claude-opus-5-5' })
  assert.deepEqual(resolvePrivateModel(connectionId, 'Work proxy', [opusKey]), { provider: 'anthropic', modelId: 'claude-opus-5-5' })
  // Connections such as OpenRouter name the maker in the model id.
  assert.deepEqual(resolvePrivateModel('byok/rs7connection/anthropic/claude-opus-5.5', 'openrouter', [opusKey]), { provider: 'anthropic', modelId: 'claude-opus-5-5' })
  assert.deepEqual(
    resolvePrivateModel('byok/rs7connection/deepseek/deepseek-v4-pro', 'openrouter', [openrouter]),
    { provider: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' },
  )
})

test('Overlay’s metered models never run a provider connection’s model', () => {
  assert.equal(resolvePrivateModel(connectionId, 'anthropic', [], { connections: false, models: true }), null)
  assert.equal(resolvePrivateModel('byok/', undefined, [anthropic], { connections: true, models: true }), null)
})
