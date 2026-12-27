import { NextRequest, NextResponse } from 'next/server'
import { sendSignInCode, signInWithEmailCode } from '@/server/auth/actions'
import { recordSignedInUser } from '@/server/auth/record-signed-in-user'
import { setPendingLegalAcceptance } from '@/server/legal/pending-legal-acceptance'
import { logger } from '@/server/observability/logger'
import { enforceRateLimits, getClientIp, rateLimitByIp } from '@/server/security/rate-limit'
import { isCurrentLegalAcceptance } from '@/shared/legal/legal-documents'
import { rejectCrossSiteSignIn } from '@/server/security/browser-mutation-origin'
import { getBaseUrl } from '@/server/web/app-url'

const TEN_MINUTES = 10 * 60_000
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** `{ email }` sends a sign-in code; `{ email, code }` signs in with it, creating the account if there isn't one. */
export async function POST(request: NextRequest) {
  const crossSite = rejectCrossSiteSignIn(request, getBaseUrl())
  if (crossSite) return crossSite
  try {
    const ipLimit = await rateLimitByIp(request, 'auth:email-code:ip', 20, TEN_MINUTES)
    if (ipLimit) return ipLimit

    const body = await request.json().catch((_error: unknown) => null)
    const email = text(body?.email).toLowerCase()
    const code = text(body?.code)
    if (!email) return NextResponse.json({ error: 'Email is required' }, { status: 400 })
    // Using the code can create an account, so the page must have shown the current terms.
    if (!isCurrentLegalAcceptance(body)) {
      return NextResponse.json({ error: 'Our terms have changed. Refresh this page and try again.' }, { status: 400 })
    }

    if (!code) {
      const sendLimit = await enforceRateLimits(request, [
        { bucket: 'auth:email-code:send', key: email, limit: 5, windowMs: TEN_MINUTES },
        { bucket: 'auth:email-code:send-ip', key: getClientIp(request), limit: 30, windowMs: 60 * 60_000 },
      ])
      if (sendLimit) return sendLimit
      const sent = await sendSignInCode(email)
      if (!sent.success) return NextResponse.json({ error: sent.error }, { status: sent.unavailable ? 503 : 400 })
      return NextResponse.json({ success: true })
    }

    const attemptLimit = await enforceRateLimits(request, [
      { bucket: 'auth:email-code:attempt', key: email, limit: 10, windowMs: TEN_MINUTES },
    ])
    if (attemptLimit) return attemptLimit
    const result = await signInWithEmailCode(email, code)
    if (!result.success || !result.user) {
      return NextResponse.json({ error: result.error }, { status: result.unavailable ? 503 : 401 })
    }
    const response = NextResponse.json({ success: true, user: result.user })
    if (!(await recordSignedInUser(request, result.user, body))) setPendingLegalAcceptance(response, body)
    return response
  } catch (error) {
    logger.error('[Auth] Email code error:', error)
    return NextResponse.json({ error: 'An unexpected error occurred. Please try again.' }, { status: 500 })
  }
}
