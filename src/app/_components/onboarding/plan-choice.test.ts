import assert from 'node:assert/strict'
import test from 'node:test'
import { planChoiceReason } from './plan-choice'

const summary = (subscription: Record<string, unknown>, state: string) => ({ subscription, executionAccess: { state, canExecute: state === 'ready' } }) as never
const trial = { planKind: 'free', status: 'trialing' }
const unseen = { firstTask: false, trialEnded: false }

test('a trial shows the plan choice once when the first task is done', () => {
  assert.equal(planChoiceReason({ taskFinished: false, summary: summary(trial, 'ready'), seen: unseen }), null)
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, 'ready'), seen: unseen }), 'first_task')
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, 'ready'), seen: { ...unseen, firstTask: true } }), null)
})

test('a trial shows the plan choice once when its time or credit ends, even after the first one', () => {
  for (const [state, expired] of [['subscription_required', false], ['ready', true]] as const) {
    assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, state), seen: { firstTask: true, trialEnded: false }, expired }), 'trial_ended')
    assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, state), seen: { firstTask: false, trialEnded: true }, expired }), null)
  }
})

test('only trials are asked, never paid workspaces or ones that never had a trial', () => {
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary({ planKind: 'paid', status: 'active' }, 'ready'), seen: unseen }), null)
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary({ planKind: 'free', status: 'active' }, 'subscription_required'), seen: unseen }), null)
})
