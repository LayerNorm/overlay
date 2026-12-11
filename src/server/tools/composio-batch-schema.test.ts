import assert from 'node:assert/strict'
import test from 'node:test'
import { asSchema } from 'ai'
import { z } from 'zod'
import { composioBatchInputSchema } from './composio-batch-schema'

const providerSchema = z.object({
  session_id: z.string(),
  tools: z.array(z.object({
    tool_slug: z.string(),
    arguments: z.record(z.string(), z.unknown()),
  })),
})

const batch = {
  session_id: 'session',
  tools: [{ tool_slug: 'GITHUB_CREATE_AN_ISSUE', arguments: { body: '["keep this as text"]' } }],
}

test('validates plain and JSON-encoded batches with the same advertised schema', async () => {
  const schema = await composioBatchInputSchema(providerSchema)
  assert.deepEqual(await schema.jsonSchema, await asSchema(providerSchema).jsonSchema)

  for (const tools of [batch.tools, JSON.stringify(batch.tools)]) {
    const input = { ...batch, tools }
    assert.deepEqual(await schema.validate!(input), { success: true, value: batch })
    assert.equal(input.tools, tools)
  }
})

test('rejects malformed JSON, non-arrays, and invalid decoded entries', async () => {
  const schema = await composioBatchInputSchema(providerSchema)
  for (const tools of ['[', '{}', '[{}]']) {
    assert.equal((await schema.validate!({ ...batch, tools })).success, false)
  }
})
