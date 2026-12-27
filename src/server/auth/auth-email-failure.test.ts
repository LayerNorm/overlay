import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyAuthEmailFailure } from './auth-email-failure'

test('an address without an account is never reported to the visitor', () => {
  for (const status of [400, 403, 404, 422]) {
    assert.equal(classifyAuthEmailFailure({ status, code: 'entity_not_found' }).serviceUnavailable, false)
  }
})

test('provider outages, bad credentials, throttling and network errors are reported', () => {
  for (const status of [401, 429, 500, 503]) {
    assert.equal(classifyAuthEmailFailure({ status }).serviceUnavailable, true)
  }
  assert.equal(classifyAuthEmailFailure(new TypeError('fetch failed')).serviceUnavailable, true)
  assert.equal(classifyAuthEmailFailure(undefined).serviceUnavailable, true)
})

test('a sign-in method switched off in WorkOS is an outage, not a bad address', () => {
  assert.deepEqual(classifyAuthEmailFailure({ status: 400, error: 'authentication_method_not_allowed' }), {
    providerCode: 'authentication_method_not_allowed', providerStatus: 400, serviceUnavailable: true,
  })
})
