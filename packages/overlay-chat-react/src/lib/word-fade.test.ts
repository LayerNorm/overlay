import assert from 'node:assert/strict'
import test from 'node:test'
import { fadeStep } from './word-fade'

test('new text steps from faint to full and then stops being highlighted', () => {
  const steps = [0, 60, 120, 200, 300, 419].map(fadeStep)
  assert.equal(steps[0], 1)
  assert.equal(steps.at(-1), 5)
  assert.deepEqual(steps, [...steps].sort())
  assert.equal(fadeStep(420), 0)
})
