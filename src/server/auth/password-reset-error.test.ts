import assert from 'node:assert/strict'
import test from 'node:test'
import { passwordResetErrorMessage } from './password-reset-error'

test('a rejected password says what to change', () => {
  const rejected = (...errors: object[]) => passwordResetErrorMessage({ code: 'password_reset_error', errors })
  assert.equal(rejected({ code: 'password_too_short', minimum_length: 10 }, { code: 'password_too_weak' }), 'Use at least 10 characters.')
  assert.match(rejected({ code: 'password_too_weak' }), /too easy to guess/)
})

test('a used, expired or unknown link never repeats its token', () => {
  const message = passwordResetErrorMessage({ code: 'password_reset_token_not_found', message: "provided token: 'secret-token'" })
  assert.match(message, /Ask for a new one/)
  assert.doesNotMatch(passwordResetErrorMessage({ message: 'secret-token' }), /secret-token/)
})
