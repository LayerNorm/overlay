import assert from 'node:assert/strict'
import test from 'node:test'
import { onboardingFirstTaskMessage, onboardingTaskMessage } from './billing-copy'

test('saved task copy distinguishes paid, free member, and free manager', () => {
  assert.equal(onboardingTaskMessage({ canManage: false, executionAccess: { state: 'ready', canExecute: true } }, 'Acme'), "Saved. Acme's budget covers this, so you can start now.")
  assert.equal(onboardingTaskMessage({ canManage: false, executionAccess: { state: 'subscription_required', canExecute: false } }, 'Acme'), 'Saved as a draft. Acme needs an active plan before tasks can run, and only owners and admins can set that up.')
  assert.equal(onboardingTaskMessage({ canManage: true, executionAccess: { state: 'subscription_required', canExecute: false } }, 'Acme'), "I've saved your first task. We'll check your workspace budget before we start.")
})

test('the first task is only called free when a trial pays for it', () => {
  const ready = { canManage: true, executionAccess: { state: 'ready' as const, canExecute: true } }
  const trial = { planKind: 'free', status: 'trialing' } as never
  const paid = { planKind: 'paid', status: 'active' } as never
  assert.match(onboardingFirstTaskMessage({ ...ready, subscription: trial }, 'Acme'), /on us/)
  assert.equal(onboardingFirstTaskMessage({ ...ready, subscription: paid }, 'Acme'), "Got it. Acme's budget covers this.")
  const unpaid = { canManage: true, executionAccess: { state: 'subscription_required' as const, canExecute: false }, subscription: trial }
  assert.equal(onboardingFirstTaskMessage(unpaid, 'Acme'), "I've saved your first task. I can start once this workspace has a plan.")
})
