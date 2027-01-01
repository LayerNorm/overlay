import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryService } from './MemoryService'
import type { MemoryRepository } from './MemoryRepository'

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
