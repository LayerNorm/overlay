import assert from 'node:assert/strict'
import test from 'node:test'
import { CHECKLIST_ITEMS, checklistDone, checklistVisible, orderedChecklistItems, parseChecklistState } from './onboarding-checklist-state'

test('the checklist has seven steps and starts hidden', () => {
  assert.equal(CHECKLIST_ITEMS.length, 7)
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

test('team workspaces see "Invite a teammate" first; solo ones keep the default order', () => {
  assert.equal(parseChecklistState(JSON.stringify({ enabled: true })).team, false)
  assert.equal(parseChecklistState(JSON.stringify({ enabled: true, team: 'yes' })).team, false)
  const team = parseChecklistState(JSON.stringify({ enabled: true, team: true }))
  assert.equal(team.team, true)
  const ordered = orderedChecklistItems(team).map((item) => item.id)
  assert.equal(ordered[0], 'invite')
  assert.equal(ordered.length, CHECKLIST_ITEMS.length)
  assert.deepEqual([...ordered].sort(), CHECKLIST_ITEMS.map((item) => item.id).sort())
  assert.deepEqual(orderedChecklistItems({ team: false }), CHECKLIST_ITEMS)
})
