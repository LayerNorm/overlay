import assert from 'node:assert/strict'
import test from 'node:test'
import { memoryDay, memoryTime } from './memory-topics'

test('memories are grouped and dated by the person’s own calendar days', () => {
  const now = new Date(2026, 11, 28, 1, 0).getTime()
  const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime()
  assert.deepEqual([at(28, 0), at(27, 23), at(26), at(21), at(20)].map(time => memoryDay(time, now)), ['Today', 'Yesterday', 'Last week', 'Last week', 'Earlier'])
  assert.equal(memoryTime(at(27, 15), now), 'Yesterday at 3:00 PM')
  assert.equal(memoryTime(at(25), now), 'Friday')
  assert.equal(memoryTime(at(9), now), 'December 9')
  assert.equal(memoryTime(new Date(2025, 2, 4).getTime(), now), 'March 4, 2025')
})
