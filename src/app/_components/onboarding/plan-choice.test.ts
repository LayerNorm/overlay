import assert from 'node:assert/strict'
import test from 'node:test'
import { planChoiceReason } from './plan-choice'

const summary = (subscription: Record<string, unknown>, state: string) => ({ subscription, executionAccess: { state, canExecute: state === 'ready' } }) as never
const trial = { planKind: 'free', status: 'trialing' }
const unseen = { firstTask: false, creditUsed: false }

test('a trial shows the plan choice once when the first task is done', () => {
  assert.equal(planChoiceReason({ taskFinished: false, summary: summary(trial, 'ready'), seen: unseen }), null)
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, 'ready'), seen: unseen }), 'first_task')
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, 'ready'), seen: { ...unseen, firstTask: true } }), null)
})

test('a trial shows the plan choice once when its credit is spent, even after the first one', () => {
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, 'subscription_required'), seen: { firstTask: true, creditUsed: false } }), 'credit_used')
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary(trial, 'subscription_required'), seen: { firstTask: false, creditUsed: true } }), null)
})

test('only trials are asked, never paid workspaces or ones that never had a trial', () => {
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary({ planKind: 'paid', status: 'active' }, 'ready'), seen: unseen }), null)
  assert.equal(planChoiceReason({ taskFinished: true, summary: summary({ planKind: 'free', status: 'active' }, 'subscription_required'), seen: unseen }), null)
})
