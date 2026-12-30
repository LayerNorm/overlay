import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkEvent } from '@overlay/app-core'
import { blockedComment, blockedReason, quickStarts } from './work'

const event = (kind: WorkEvent['kind'], data: Record<string, unknown> = {}): WorkEvent => ({ id: String(Math.random()), workItemId: 't', actorPrincipalId: 'p', kind, data, createdAt: 0 })

test('the reason a task is blocked is the last one given since it was marked', () => {
  const said = event('comment', { body: blockedComment('No receipt') })
  assert.equal(blockedReason([event('blocked'), said, event('comment', { body: 'ok' })]), 'No receipt')
  assert.equal(blockedReason([event('blocked'), said, event('blocked'), event('blocked')]), null)
  assert.equal(blockedReason(undefined), null)
})

test('only times still to come are offered for an agent to start', () => {
  const evening = new Date(2026, 11, 29, 20)
  const times = quickStarts(evening)
  assert.deepEqual(times.map((time) => time.label), ['In an hour', 'Tomorrow morning', 'Monday morning'])
  assert.ok(times.every((time) => time.at > evening.getTime()))
  assert.equal(new Date(times[2]!.at).getDay(), 1)
  // On a Sunday tomorrow is Monday already.
  assert.ok(!quickStarts(new Date(2027, 0, 3, 8)).some((time) => time.label === 'Monday morning'))
})
