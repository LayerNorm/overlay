import assert from 'node:assert/strict'
import test from 'node:test'
import { NEW_PROGRESS, parseSetupProgress, purposeOf, purposeOfRole } from './setup-content'

test('what a workspace is for is read from a choice or plain words', () => {
  assert.equal(purposeOf('Software'), 'software')
  assert.equal(purposeOf('We write blog posts'), 'marketing')
  assert.equal(purposeOf('finding leads'), 'sales')
  assert.equal(purposeOf('answer customers'), 'support')
  assert.equal(purposeOf('monthly budget'), 'finance')
  assert.equal(purposeOf('Planning a wedding'), 'other')
  assert.equal(purposeOfRole('Engineering'), 'software')
  assert.equal(purposeOfRole('Student'), 'other')
})

test('saved progress survives a reload, and anything broken starts over', () => {
  const saved = { ...NEW_PROGRESS, step: 'plan', purpose: 'sales', taskId: 't1', task: 'Do it', chosen: 'teams', invites: ['a@b.co'] }
  assert.deepEqual(parseSetupProgress(JSON.stringify(saved)), saved)
  assert.deepEqual(parseSetupProgress('{'), NEW_PROGRESS)
  assert.deepEqual(parseSetupProgress(null), NEW_PROGRESS)
  assert.equal(parseSetupProgress(JSON.stringify({ step: 'name' })).step, 'work')
  assert.equal(parseSetupProgress(JSON.stringify({ step: 'plan' })).step, 'task', 'the plan needs a task')
})
