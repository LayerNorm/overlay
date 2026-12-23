import assert from 'node:assert/strict'
import test from 'node:test'
import { glide } from './glide-height'

test('a new line opens gradually, never overshoots and ends exactly there', () => {
  let state = { height: 23, speed: 0 }
  let biggest = 0
  let frames = 0
  while (state.height !== 46 && frames < 120) {
    const next = glide(state, 46, 1 / 60)
    biggest = Math.max(biggest, next.height - state.height)
    assert.ok(next.height <= 46.01)
    state = next
    frames++
  }
  assert.equal(state.height, 46)
  assert.ok(biggest < 4, `moved ${biggest}px in one frame`)
  assert.ok(frames < 45, `took ${frames} frames`)
})
