import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'

function signedTicket(payload: Record<string, unknown>, secret: string) {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = createHmac('sha256', secret).update(encodedPayload).digest('hex')
  return `${encodedPayload}.${signature}`
}

test('email verification tickets contain normalized email and accept legacy extra fields', async () => {
  const secret = 'test-email-verification-ticket-secret'
  const previousSecret = process.env.SESSION_SECRET
  process.env.SESSION_SECRET = secret

  try {
    const { createEmailVerificationTicket, readEmailVerificationTicket } = await import('./workos-auth')
    const ticket = createEmailVerificationTicket({ email: '  Person@Example.COM ' })
    const parsed = readEmailVerificationTicket(ticket)

    assert.ok(parsed)
    assert.deepEqual(Object.keys(parsed).sort(), ['email', 'expiresAt'])
    assert.equal(parsed.email, 'person@example.com')

    const legacyExpiry = Date.now() + 60_000
    const legacyTicket = signedTicket({
      email: 'Legacy@Example.com',
      expiresAt: legacyExpiry,
      userId: 'legacy-user',
    }, secret)
    assert.deepEqual(readEmailVerificationTicket(legacyTicket), {
      email: 'legacy@example.com',
      expiresAt: legacyExpiry,
    })

    const expiredTicket = signedTicket({
      email: 'expired@example.com',
      expiresAt: Date.now() - 1,
    }, secret)
    assert.equal(readEmailVerificationTicket(expiredTicket), null)
  } finally {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET
    else process.env.SESSION_SECRET = previousSecret
  }
})
