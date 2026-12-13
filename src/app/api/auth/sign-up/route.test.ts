import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { NextRequest } from 'next/server'

const createUserStartedAt = new Map<string, number>()
const acceptedUserIds: string[] = []
const createUser = mock.fn(async (email: string) => {
  createUserStartedAt.set(email, Date.now())
  if (email === 'new@example.com') {
    return {
      success: true,
      pendingEmailVerification: true,
      verificationTicket: 'new-ticket',
      user: { id: 'new-user', email, emailVerified: false },
    }
  }
  return {
    success: true,
    pendingEmailVerification: true,
    verificationTicket: 'existing-ticket',
  }
})

mock.module('@/server/auth/actions', {
  namedExports: { createUser },
})
mock.module('@/server/security/rate-limit', {
  namedExports: {
    enforceRateLimits: async () => null,
    getClientIp: () => '127.0.0.1',
    rateLimitByIp: async () => null,
  },
})
mock.module('@/server/legal/legal-acceptance', {
  namedExports: {
    LegalAcceptanceError: class extends Error {
      statusCode = 400
    },
    recordLegalAcceptance: mock.fn(async ({ userId }: { userId: string }) => {
      acceptedUserIds.push(userId)
    }),
    requireCurrentLegalAcceptance: () => ({ accepted: true }),
  },
})
mock.module('@/server/observability/logger', {
  namedExports: { logger: { error: () => undefined } },
})

function request(email: string) {
  return new NextRequest('https://overlay.example/api/auth/sign-up', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'long-enough-password' }),
  })
}

test('new and existing emails receive the same padded sign-up response', async () => {
  const { POST, SIGN_UP_MIN_RESPONSE_MS } = await import('./route')
  const [newResponse, existingResponse] = await Promise.all([
    POST(request('new@example.com')),
    POST(request('existing@example.com')),
  ])

  assert.equal(newResponse.status, 200)
  assert.equal(existingResponse.status, 200)

  const newBody = await newResponse.json() as Record<string, unknown>
  const existingBody = await existingResponse.json() as Record<string, unknown>
  const expectedKeys = ['message', 'pendingEmailVerification', 'success', 'verificationTicket']

  assert.deepEqual(Object.keys(newBody).sort(), expectedKeys)
  assert.deepEqual(Object.keys(existingBody).sort(), expectedKeys)
  assert.equal(Object.hasOwn(newBody, 'user'), false)
  assert.equal(Object.hasOwn(existingBody, 'user'), false)
  assert.equal(newBody.message, 'If this email can be used, we sent a verification code to it.')
  assert.equal(existingBody.message, newBody.message)
  assert.equal(newBody.pendingEmailVerification, true)
  assert.equal(existingBody.pendingEmailVerification, true)
  assert.equal(newBody.success, true)
  assert.equal(existingBody.success, true)

  for (const email of ['new@example.com', 'existing@example.com']) {
    const startedAt = createUserStartedAt.get(email)
    assert.notEqual(startedAt, undefined)
    assert.ok(Date.now() - startedAt! >= SIGN_UP_MIN_RESPONSE_MS)
  }
  assert.deepEqual(acceptedUserIds, ['new-user'])
})
