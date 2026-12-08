import assert from 'node:assert/strict'
import test from 'node:test'
import type { LocalThread } from '@overlay/desktop-bridge'
import { mergeLocalThreads } from './local-thread-list'

const thread = (id: string, updatedAt: number, title = id) => ({ id, updatedAt, title }) as LocalThread

test('a fresh page replaces older copies and keeps the order the pages use', () => {
  const merged = mergeLocalThreads([thread('b', 3), thread('a', 3), thread('c', 1)], [thread('c', 9, 'renamed'), thread('new', 3)])
  assert.deepEqual(merged.map(({ id }) => id), ['c', 'new', 'b', 'a'])
  assert.equal(merged[0]!.title, 'renamed')
})
