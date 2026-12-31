import assert from 'node:assert/strict'
import test from 'node:test'
import { sizeWithin } from './photoFit'

test('a shrunk picture has whole pixels on both sides, whichever is longer', () => {
  assert.deepEqual(sizeWithin({ width: 4288, height: 2848 }, 1568), { width: 1568, height: 1041 })
  assert.deepEqual(sizeWithin({ width: 2848, height: 4288 }, 1568), { width: 1041, height: 1568 })
})

test('a small picture keeps its size and a sliver never disappears', () => {
  assert.deepEqual(sizeWithin({ width: 300, height: 200 }, 1568), { width: 300, height: 200 })
  assert.deepEqual(sizeWithin({ width: 9000, height: 2 }, 1024), { width: 1024, height: 1 })
})
