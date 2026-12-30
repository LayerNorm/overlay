import assert from 'node:assert/strict'
import test from 'node:test'
import { byokModelId } from './byok-model-conversion'
import { settingsAfterDisconnect, settingsAfterModelToggle } from './connection-models'
import { DEFAULT_CURATED_CHAT_MODEL_IDS } from './model-data'
import { DEFAULT_MODEL_ID } from './model-types'

test('turning a model on keeps the standard list, and leaves an unset order alone', () => {
  const on = settingsAfterModelToggle({ enabledChatModelIds: [], modelOrder: [] }, 'byok/a/m', true)
  assert.deepEqual(on, { enabledChatModelIds: [...DEFAULT_CURATED_CHAT_MODEL_IDS, 'byok/a/m'] })
  const off = settingsAfterModelToggle({ enabledChatModelIds: ['x', 'byok/a/m'], modelOrder: ['byok/a/m', 'x'] }, 'byok/a/m', false)
  assert.deepEqual(off, { enabledChatModelIds: ['x'], modelOrder: ['x'] })
})

test('disconnecting a key removes its models everywhere, and replaces a default that used it', () => {
  const model = byokModelId('key', 'm')
  const settings = { enabledChatModelIds: [model], modelOrder: [model, 'x'], defaultActModelId: model, defaultAskModelIds: [model] }
  assert.deepEqual(settingsAfterDisconnect(settings, { _id: 'key', providerId: 'openrouter', enabledModelIds: ['m'] }), {
    enabledChatModelIds: [...DEFAULT_CURATED_CHAT_MODEL_IDS], modelOrder: ['x'], defaultActModelId: DEFAULT_MODEL_ID, defaultAskModelIds: [DEFAULT_MODEL_ID],
  })
  // A subscription's default stays, so signing in again picks up where it was.
  const kept = settingsAfterDisconnect(settings, { _id: 'key', providerId: 'subscription:codex', enabledModelIds: ['m'] })
  assert.equal('defaultActModelId' in kept || 'defaultAskModelIds' in kept, false)
})
