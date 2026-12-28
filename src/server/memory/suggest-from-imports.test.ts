import assert from 'node:assert/strict'
import test from 'node:test'
import { FatalError } from 'workflow'
import { ActConversationServiceError } from '@/server/conversations/ActEntitlementService'
import { suggestMemoriesFromImports } from './suggest-from-imports'

const person = { userId: 'ada', workspaceId: 'ws' }

function setup(authorize: () => Promise<{ requiresZeroDataRetention: boolean } | null>) {
  const calls: string[] = []
  const asked: unknown[] = []
  const deps = {
    words: async () => ({ chats: [{ title: 'Bakery', updatedAt: 1, messages: ['I own a bakery'] }], modelId: 'm' }),
    authorize: async (...args: unknown[]) => { asked.push(args[2]); return await authorize() },
    limits: async () => ({ contextWindow: 200_000, maxOutputTokens: 8_000 }),
    memories: async () => { calls.push('memories'); return [{ content: 'Lives in Lisbon.' }] },
    generate: async () => { calls.push('model'); return { text: '["Owns a bakery."]', finished: true, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0 } } },
    charge: async () => { calls.push('charge'); return { budgetLow: false } },
  }
  return { calls, asked, run: () => suggestMemoriesFromImports(person, deps as never) }
}

test('someone whose role may not use memory has none read and no model called', async () => {
  const refused = setup(async () => { throw new FatalError('Background model calls are unavailable.') })
  assert.deepEqual(await refused.run(), { ok: false, reason: 'model' })
  assert.deepEqual(refused.asked, [{ usesMemory: true }])
  assert.deepEqual(refused.calls, [])
})

test('a plan or privacy setting that refuses the model says so, and a real failure stays one', async () => {
  const message = 'Your settings only allow zero data retention models.'
  const refused = setup(async () => { throw new ActConversationServiceError({ error: 'zdr_model_required', message }, 400) })
  assert.deepEqual(await refused.run(), { ok: false, reason: 'refused', status: 400, message })
  assert.deepEqual(refused.calls, [])
  await assert.rejects(setup(async () => { throw new Error('down') }).run(), /down/)
})

test('without budget left nothing is read either', async () => {
  const broke = setup(async () => null)
  assert.deepEqual(await broke.run(), { ok: false, reason: 'budget' })
  assert.deepEqual(broke.calls, [])
})

test('suggestions come back and are charged', async () => {
  const allowed = setup(async () => ({ requiresZeroDataRetention: false }))
  assert.deepEqual(await allowed.run(), { ok: true, suggestions: ['Owns a bakery.'] })
  assert.deepEqual(allowed.calls, ['memories', 'model', 'charge'])
})
