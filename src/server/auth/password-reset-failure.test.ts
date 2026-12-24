import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyPasswordResetFailure } from './password-reset-failure'

test('an address without an account is never reported to the visitor', () => {
  for (const status of [400, 403, 404, 422]) {
    assert.equal(classifyPasswordResetFailure({ status, code: 'entity_not_found' }).serviceUnavailable, false)
  }
})

test('provider outages, bad credentials, throttling and network errors are reported', () => {
  for (const status of [401, 429, 500, 503]) {
    assert.equal(classifyPasswordResetFailure({ status }).serviceUnavailable, true)
  }
  assert.equal(classifyPasswordResetFailure(new TypeError('fetch failed')).serviceUnavailable, true)
  assert.equal(classifyPasswordResetFailure(undefined).serviceUnavailable, true)
})
