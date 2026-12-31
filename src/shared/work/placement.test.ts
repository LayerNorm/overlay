import assert from 'node:assert/strict'
import test from 'node:test'
import { waitingOn } from './placement'
import { proposalSummary } from './proposals'

test('waitingOn finds every task that waits, directly or through others, so no loop can be made', () => {
  const items = [{ id: 'a', blockedBy: [] }, { id: 'b', blockedBy: ['a'] }, { id: 'c', blockedBy: ['b'] }, { id: 'd', blockedBy: [] }]
  assert.deepEqual([...waitingOn('a', items)].sort(), ['b', 'c'])
  assert.deepEqual([...waitingOn('c', items)], [])
})

test('proposalSummary counts only the states that are there', () => {
  assert.equal(proposalSummary([{ status: 'proposed', archived: false }]), 'Proposed 1 task · 1 needs approval')
  assert.equal(proposalSummary([{ status: 'todo', archived: false }, { status: 'proposed', archived: true }]), 'Proposed 2 tasks · 1 approved · 1 dismissed')
})
