import assert from 'node:assert/strict'
import test from 'node:test'
import { fadeStep } from './word-fade'

test('new text steps from faint to full and then stops being highlighted', () => {
  const steps = [0, 60, 120, 200, 300, 619].map(fadeStep)
  assert.equal(steps[0], 1)
  assert.equal(steps.at(-1), 10)
  assert.deepEqual(steps, [...steps].sort((a, b) => a - b))
  assert.equal(fadeStep(620), 0)
})
