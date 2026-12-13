import { logger } from '@/server/observability/logger'
import { NextRequest, NextResponse } from 'next/server'
import { createUser } from '@/server/auth/actions'
import { enforceRateLimits, getClientIp, rateLimitByIp } from '@/server/security/rate-limit'
import {
  LegalAcceptanceError,
  recordLegalAcceptance,
  requireCurrentLegalAcceptance,
} from '@/server/legal/legal-acceptance'

export const SIGN_UP_MIN_RESPONSE_MS = 1500

async function waitForSignUpMinResponse(startedAt: number) {
  const remainingMs = startedAt + SIGN_UP_MIN_RESPONSE_MS - Date.now()
  if (remainingMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, remainingMs))
  }
}

export async function POST(request: NextRequest) {
  let createUserStartedAt: number | undefined
  try {
    const rateLimitResponse = await rateLimitByIp(request, 'auth:sign-up', 5, 10 * 60_000)
    if (rateLimitResponse) return rateLimitResponse

    const body = await request.json()
    const { email, password, firstName, lastName } = body
    const legalAcceptance = requireCurrentLegalAcceptance(body)
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      )
    }

    // Basic password validation
    if (password.length < 8) {
      return NextResponse.json(
        { error: 'Password must be at least 8 characters' },
        { status: 400 }
      )
    }

    const emailLimitResponse = await enforceRateLimits(request, [
      { bucket: 'auth:sign-up:email', key: normalizedEmail, limit: 3, windowMs: 60 * 60_000 },
      { bucket: 'auth:sign-up:ip-combined', key: getClientIp(request), limit: 10, windowMs: 60 * 60_000 },
    ])
    if (emailLimitResponse) return emailLimitResponse

    const startedAt = Date.now()
    createUserStartedAt = startedAt
    const result = await createUser(email, password, firstName, lastName)

    if (!result.success) {
      await waitForSignUpMinResponse(startedAt)
      return NextResponse.json(
        { error: 'If this email can be used, we will send the next step by email.' },
        { status: 400 }
      )
    }

    if (result.user?.id) {
      await recordLegalAcceptance({
        acceptance: legalAcceptance,
        context: 'password_signup',
        request,
        userId: result.user.id,
      })
    }

    await waitForSignUpMinResponse(startedAt)
    return NextResponse.json({
      success: true,
      verificationTicket: result.verificationTicket,
      pendingEmailVerification: true,
      message: 'If this email can be used, we sent a verification code to it.',
    })
  } catch (error) {
    if (createUserStartedAt !== undefined) {
      await waitForSignUpMinResponse(createUserStartedAt)
    }
    if (error instanceof LegalAcceptanceError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    logger.error('[Auth] Sign-up error:', error)
    return NextResponse.json(
      { error: 'An unexpected error occurred' },
      { status: 500 }
    )
  }
}
