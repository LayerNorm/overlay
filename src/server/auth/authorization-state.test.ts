import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AUTH_STATE_MAX_AGE_SECONDS,
  parseAuthorizationStatePayload,
  validateAndConsumeAuthorizationState,
} from './authorization-state'

const NOW = 1_700_000_000_000

function statePayload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    nonce: 'nonce-1',
    redirectTo: '/home',
    issuedAt: NOW,
    ...overrides,
  })
}

test('parseAuthorizationStatePayload accepts a fresh state', () => {
  assert.deepEqual(parseAuthorizationStatePayload(statePayload(), NOW), {
    nonce: 'nonce-1',
    redirectTo: '/home',
    issuedAt: NOW,
  })
})

test('parseAuthorizationStatePayload accepts a state issued 599 seconds ago', () => {
  assert.ok(
    parseAuthorizationStatePayload(
      statePayload({ issuedAt: NOW - 599_000 }),
      NOW,
    ),
  )
})

test('parseAuthorizationStatePayload rejects a state issued 601 seconds ago', () => {
  assert.equal(
    parseAuthorizationStatePayload(
      statePayload({ issuedAt: NOW - 601_000 }),
      NOW,
    ),
    null,
  )
})

test('parseAuthorizationStatePayload rejects a state without issuedAt', () => {
  assert.equal(parseAuthorizationStatePayload(statePayload({ issuedAt: undefined }), NOW), null)
})

test('parseAuthorizationStatePayload rejects a state issued two minutes in the future', () => {
  assert.equal(
    parseAuthorizationStatePayload(
      statePayload({ issuedAt: NOW + 120_000 }),
      NOW,
    ),
    null,
  )
})

test('parseAuthorizationStatePayload rejects an invalid code challenge', () => {
  assert.equal(
    parseAuthorizationStatePayload(statePayload({ codeChallenge: 'invalid' }), NOW),
    null,
  )
})

test('parseAuthorizationStatePayload rejects a missing nonce', () => {
  assert.equal(parseAuthorizationStatePayload(statePayload({ nonce: undefined }), NOW), null)
})

test('parseAuthorizationStatePayload rejects a missing redirect target', () => {
  assert.equal(
    parseAuthorizationStatePayload(statePayload({ redirectTo: undefined }), NOW),
    null,
  )
})

test('parseAuthorizationStatePayload rejects malformed JSON', () => {
  assert.equal(parseAuthorizationStatePayload('{', NOW), null)
})

test('validateAndConsumeAuthorizationState does not consume an invalid state', async () => {
  let consumerCalls = 0
  const state = await validateAndConsumeAuthorizationState(
    statePayload({ issuedAt: NOW - (AUTH_STATE_MAX_AGE_SECONDS + 1) * 1000 }),
    async () => {
      consumerCalls += 1
      return true
    },
    NOW,
  )

  assert.equal(state, null)
  assert.equal(consumerCalls, 0)
})

test('validateAndConsumeAuthorizationState rejects a replayed nonce', async () => {
  const consumedNonces = new Set<string>()
  const consumeNonce = async ({ nonce }: { nonce: string }) => {
    if (consumedNonces.has(nonce)) return false
    consumedNonces.add(nonce)
    return true
  }
  const payload = statePayload()

  assert.deepEqual(
    await validateAndConsumeAuthorizationState(payload, consumeNonce, NOW),
    {
      nonce: 'nonce-1',
      redirectTo: '/home',
      issuedAt: NOW,
    },
  )
  assert.equal(await validateAndConsumeAuthorizationState(payload, consumeNonce, NOW), null)
})

test('validateAndConsumeAuthorizationState sets nonce expiry from issuedAt', async () => {
  let receivedExpiresAt: number | undefined
  await validateAndConsumeAuthorizationState(
    statePayload(),
    async ({ expiresAt }) => {
      receivedExpiresAt = expiresAt
      return true
    },
    NOW,
  )

  assert.equal(receivedExpiresAt, NOW + 600_000)
})

test('validateAndConsumeAuthorizationState fails closed when nonce consumption throws', async () => {
  assert.equal(
    await validateAndConsumeAuthorizationState(
      statePayload(),
      async () => {
        throw new Error('consumer failure')
      },
      NOW,
    ),
    null,
  )
})
