import assert from 'node:assert/strict'
import test from 'node:test'
import { CHECKLIST_ITEMS, checklistDone, checklistItems, checklistVisible, parseChecklistState } from './onboarding-checklist-state'

test('the checklist has seven steps and starts hidden', () => {
  assert.equal(CHECKLIST_ITEMS.length, 8)
  assert.equal(checklistVisible(parseChecklistState(null)), false)
  assert.equal(checklistVisible(parseChecklistState('not json')), false)
})

test('the checklist shows once enabled, until dismissed or every step is done', () => {
  const enabled = parseChecklistState(JSON.stringify({ enabled: true, done: ['first-task', 'first-task', 'bogus'] }))
  assert.deepEqual(enabled.done, ['first-task'])
  assert.equal(checklistVisible(enabled), true)
  assert.equal(checklistVisible({ ...enabled, dismissed: true }), false)
  assert.equal(checklistVisible({ ...enabled, done: CHECKLIST_ITEMS.map((item) => item.id) }), false)
})

test('a step clicked before checks were real is no longer done; one seen since stays done', () => {
  const legacy = parseChecklistState(JSON.stringify({ enabled: true, done: ['first-task', 'invite', 'slack'] }))
  assert.deepEqual(legacy.done, ['first-task'])
  const verified = parseChecklistState(JSON.stringify({ enabled: true, verified: true, done: ['invite', 'slack'] }))
  assert.deepEqual(verified.done, ['invite', 'slack'])
  assert.deepEqual([...checklistDone(verified, ['desktop', 'invite'])], ['invite', 'slack', 'desktop'])
})

test('a workspace has its own list, and inviting is left out without Teams', () => {
  const owner = parseChecklistState(JSON.stringify({ enabled: true, verified: true, list: 'owner', done: ['ws-ai', 'ws-agents', 'ws-apps', 'ws-task', 'ws-plan'] }))
  assert.equal(owner.list, 'owner')
  assert.equal(checklistItems('owner').length, 6)
  assert.equal(checklistItems('owner', false).some((item) => item.id === 'ws-invite'), false)
  assert.equal(checklistVisible(owner), true, 'inviting is still left on Teams')
  assert.equal(checklistVisible(owner, new Set(owner.done), false), false, 'nothing is left on Personal')
  assert.deepEqual(checklistItems('member').map((item) => item.id), ['my-apps', 'ws-task'])
  assert.equal(parseChecklistState(JSON.stringify({ enabled: true, list: 'bogus' })).list, 'account')
})
