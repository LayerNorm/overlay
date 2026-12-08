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
