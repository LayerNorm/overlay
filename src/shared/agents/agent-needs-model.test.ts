import assert from 'node:assert/strict'
import test from 'node:test'
import { agentNeedsModel, replacementModels } from './agent-needs-model'

const connections = [{ _id: 'mine', scope: 'personal' as const }, { _id: 'shared', scope: 'workspace' as const }]

test('only a workspace agent on a connection the workspace lacks needs a model', () => {
  assert.equal(agentNeedsModel({ modelId: 'byok/mine/claude-opus-5-6', visibility: 'workspace' }, connections), true)
  assert.equal(agentNeedsModel({ modelId: 'byok/shared/claude-opus-5-6', visibility: 'workspace' }, connections), false)
  assert.equal(agentNeedsModel({ modelId: 'anthropic/claude-opus-5.6', visibility: 'workspace' }, connections), false)
  assert.equal(agentNeedsModel({ modelId: 'byok/mine/claude-opus-5-6', visibility: 'creator' }, connections), false)
  // A teammate never sees the mover's own connection.
  assert.equal(agentNeedsModel({ modelId: 'byok/mine/claude-opus-5-6', visibility: 'workspace' }, []), true)
})

test('the same model comes first, then the workspace\'s providers, then recommendations', () => {
  const models = [
    { id: 'a', name: 'DeepSeek V4' }, { id: 'b', name: 'Claude Opus 5.6' }, { id: 'c', name: 'GPT-6' },
    { id: 'byok/shared/x', name: 'Llama', connectionScope: 'workspace' as const },
  ]
  assert.deepEqual(replacementModels(models, 'claude opus 5.6', ['c', 'b', 'missing'], 3).map((model) => model.id), ['b', 'byok/shared/x', 'c'])
  assert.deepEqual(replacementModels(models, null, ['c'], 4).map((model) => model.id), ['byok/shared/x', 'c'])
})
