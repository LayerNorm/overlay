import { beforeEach, expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'

const mocks = vi.hoisted(() => ({
  sendSignInCode: vi.fn(),
  signInWithEmailCode: vi.fn(),
  upsertFromSession: vi.fn(),
  recordLegalAcceptance: vi.fn(),
  enforceRateLimits: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/server/observability/logger', () => ({ logger: { error: vi.fn() } }))
vi.mock('@/server/auth/actions', () => ({ sendSignInCode: mocks.sendSignInCode, signInWithEmailCode: mocks.signInWithEmailCode }))
vi.mock('@/server/bootstrap', () => ({ getOverlayServerContext: () => ({ userService: { upsertFromSession: mocks.upsertFromSession } }) }))
vi.mock('@/server/legal/legal-acceptance', () => ({ recordLegalAcceptance: mocks.recordLegalAcceptance }))
vi.mock('@/server/security/rate-limit', () => ({
  enforceRateLimits: mocks.enforceRateLimits,
  getClientIp: () => '203.0.113.1',
  rateLimitByIp: async () => null,
}))

import { POST } from './route'

const terms = currentLegalAcceptancePayload()
const post = async (body: Record<string, unknown>, headers: Record<string, string> = {}) => {
  const response = await POST(new NextRequest('https://overlay.test/api/auth/email-code', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers },
  }))
  return { status: response.status, body: await response.json(), pending: response.cookies?.get('overlay_legal_acceptance_pending')?.value }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.enforceRateLimits.mockResolvedValue(null)
  mocks.sendSignInCode.mockResolvedValue({ success: true })
  mocks.signInWithEmailCode.mockResolvedValue({ success: true, user: { id: 'user_1', email: 'a@example.test' } })
  mocks.upsertFromSession.mockResolvedValue({ isNewUser: false })
})

test('an email alone sends a code and signs nobody in', async () => {
  expect(await post({ email: ' A@Example.test ', ...terms })).toMatchObject({ status: 200, body: { success: true } })
  expect(mocks.sendSignInCode).toHaveBeenCalledWith('a@example.test')
  expect(mocks.signInWithEmailCode).not.toHaveBeenCalled()
})

test('the code signs in an existing person without recording the terms again', async () => {
  const result = await post({ email: 'a@example.test', code: '123456', ...terms })
  expect(result.status).toBe(200)
  expect(result.pending).toBeUndefined()
  expect(mocks.recordLegalAcceptance).not.toHaveBeenCalled()
})

test('the code records the terms once for a new person, and keeps them for later if saving fails', async () => {
  mocks.upsertFromSession.mockResolvedValueOnce({ isNewUser: true })
  await post({ email: 'a@example.test', code: '123456', ...terms })
  expect(mocks.recordLegalAcceptance).toHaveBeenCalledWith(expect.objectContaining({ context: 'account_signup', userId: 'user_1' }))
  mocks.upsertFromSession.mockRejectedValueOnce(new Error('offline'))
  const result = await post({ email: 'a@example.test', code: '123456', ...terms })
  expect(result.status).toBe(200)
  expect(result.pending).toBe(`${terms.termsVersion}.${terms.privacyVersion}`)
})

test('old terms, limits, wrong codes and outages are refused', async () => {
  expect((await post({ email: 'a@example.test' })).status).toBe(400)
  expect((await post({ ...terms })).status).toBe(400)
  mocks.enforceRateLimits.mockResolvedValueOnce(Response.json({ error: 'Too many requests' }, { status: 429 }))
  expect((await post({ email: 'a@example.test', code: '123456', ...terms })).status).toBe(429)
  expect(mocks.signInWithEmailCode).not.toHaveBeenCalled()
  mocks.signInWithEmailCode.mockResolvedValueOnce({ success: false, error: 'Wrong' })
  expect((await post({ email: 'a@example.test', code: '000000', ...terms })).status).toBe(401)
  mocks.sendSignInCode.mockResolvedValueOnce({ success: false, unavailable: true, error: 'Later' })
  expect((await post({ email: 'a@example.test', ...terms })).status).toBe(503)
  expect(mocks.upsertFromSession).not.toHaveBeenCalled()
})

test('another site cannot sign a visitor in to its own account', async () => {
  const body = { email: 'attacker@example.test', code: '123456', ...terms }
  expect((await post(body, { 'content-type': 'text/plain' })).status).toBe(415)
  expect((await post(body, { origin: 'https://attacker.test' })).status).toBe(403)
  expect((await post(body, { origin: 'null' })).status).toBe(403)
  expect(mocks.signInWithEmailCode).not.toHaveBeenCalled()
  expect((await post(body, { origin: 'https://overlay.test', 'sec-fetch-site': 'same-origin' })).status).toBe(200)
})
