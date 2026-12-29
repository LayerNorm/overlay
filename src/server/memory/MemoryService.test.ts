import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import { ConvexError } from 'convex/values'
import { MemoryService, MemoryServiceError } from './MemoryService'
import type { MemoryRepository } from './MemoryRepository'

test('Free’s memory limit becomes a plain 402 with its code; other failures pass through', async () => {
  const refusing = (error: Error) => new MemoryService({ create: async () => { throw error } } as unknown as MemoryRepository)
  const limited = await refusing(new ConvexError('FREE_MEMORY_LIMIT')).create({ content: 'x', userId: 'u', workspaceId: 'w' })
    .then(() => null, (error: unknown) => error)
  assert.ok(limited instanceof MemoryServiceError)
  assert.equal(limited.statusCode, 402)
  assert.equal(limited.code, 'FREE_MEMORY_LIMIT')
  assert.equal(limited.message, 'Free includes 500 memories. Delete some, or move to Personal for unlimited memories.')
  const other = new Error('boom')
  await assert.rejects(refusing(other).create({ content: 'x', userId: 'u' }), (error) => error === other)
})

test('a person’s long text starts an import of any length; short text and an agent’s memory are saved as one', async () => {
  const started: Array<{ text: string }> = [], saved: string[] = []
  const service = new MemoryService({
    startImport: async (args: { text: string }) => { started.push(args); return 'import-1' },
    create: async ({ content }: { content: string }) => { saved.push(content); return { _id: `m${saved.length}`, content } },
  } as unknown as MemoryRepository)
  const long = 'Works at Acme. '.repeat(20_000)
  assert.deepEqual(await service.create({ content: long, source: 'manual', userId: 'u', workspaceId: 'w' }), { count: 0, ids: [], importId: 'import-1', memory: null })
  assert.equal(started[0]!.text, long)
  assert.deepEqual((await service.create({ content: 'Lives in Lisbon', source: 'manual', userId: 'u', workspaceId: 'w' })).ids, ['m1'])
  const note = 'Customers ask about pricing first. '.repeat(20).trim()
  assert.equal((await service.create({ content: note, source: 'chat', userId: 'agent-memory:a', workspaceId: 'w' })).count, 1)
  assert.deepEqual(saved, ['Lives in Lisbon', note])
})
