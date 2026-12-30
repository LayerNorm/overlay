import assert from 'node:assert/strict'
import test from 'node:test'
import { readWholeThread } from './read-whole-thread'

test('reads every page in order, and never returns part of a thread', async () => {
  const at = (createdAt: number) => ({ createdAt, insertedAt: createdAt })
  const pages = [
    { messages: ['b', 'a'], positions: [at(2), at(1)], complete: false },
    { messages: ['c'], positions: [at(3)], complete: true },
  ]
  const asked: unknown[] = []
  assert.deepEqual(await readWholeThread(async range => { asked.push(range.oldest); return pages[asked.length - 1]! }), ['a', 'b', 'c'])
  assert.deepEqual(asked, [undefined, { ...at(2), inclusive: false }])
  await assert.rejects(readWholeThread(async () => ({ messages: [], positions: [], complete: false })))
})
