import { logger } from '@/server/observability/logger'
import { NextRequest, NextResponse } from 'next/server'
import { unstable_rethrow } from 'next/navigation'
import {
  consumeAuthorizationState,
  handleCallback,
  getBaseUrl,
  MOBILE_AUTH_REDIRECT_PATH,
} from '@/server/auth/actions'
import { getOverlaySession } from '@/server/auth/session'
import { logAuthDebug, summarizeSessionForLog } from '@/server/auth/auth-debug'
import { convex as serverConvex } from '@/server/database/convex'
import { recordSignedInUser } from '@/server/auth/record-signed-in-user'
import { decodePendingLegalAcceptance, PENDING_LEGAL_ACCEPTANCE_COOKIE } from '@/server/legal/pending-legal-acceptance'
import { createHash, randomBytes } from 'crypto'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { encryptSessionTransferPayload } from '@/server/auth/session-transfer-crypto'

const SESSION_TRANSFER_TTL_MS = 90 * 1000

function hashTransferTokenForLog(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 12)
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const error = searchParams.get('error')
  const errorDescription = searchParams.get('error_description')

  // Handle OAuth errors
  if (error) {
    const errorMsg = encodeURIComponent(errorDescription || error)
    return NextResponse.redirect(`${getBaseUrl()}/auth/sign-in?error=${errorMsg}`)
  }

  if (!code) {
    return NextResponse.redirect(`${getBaseUrl()}/auth/sign-in?error=No authorization code received`)
  }

  try {
    logAuthDebug('/api/auth/callback start', {
      hasCode: Boolean(code),
      hasState: Boolean(state),
    })
    const authState = await consumeAuthorizationState(state)
    if (!authState) {
      return NextResponse.redirect(`${getBaseUrl()}/auth/sign-in?error=Invalid or expired authentication state`)
    }
    const result = await handleCallback(code)

    if (!result.success || !result.user) {
      const errorMsg = encodeURIComponent(result.error || 'Authentication failed')
      return NextResponse.redirect(`${getBaseUrl()}/auth/sign-in?error=${errorMsg}`)
    }

    const userRecorded = await recordSignedInUser(
      request,
      result.user,
      decodePendingLegalAcceptance(request.cookies.get(PENDING_LEGAL_ACCEPTANCE_COOKIE)?.value),
    )
    const session = await getOverlaySession(request)
    logAuthDebug('/api/auth/callback post-handleCallback session', summarizeSessionForLog(session))

    const finish = (response: NextResponse) => {
      if (userRecorded) response.cookies.delete(PENDING_LEGAL_ACCEPTANCE_COOKIE)
      return response
    }

    const redirectTo = authState.redirectTo

    // Handle mobile app auth: generate a transfer token and deep link directly
    // instead of redirecting to a separate page that may not be deployed.
    if (redirectTo === MOBILE_AUTH_REDIRECT_PATH && session) {
      try {
        if (!authState.codeChallenge) {
          return NextResponse.redirect(`${getBaseUrl()}/auth/sign-in?error=Missing native auth code challenge`)
        }
        const authData = {
          userId: session.user.id,
          email: session.user.email,
          firstName: session.user.firstName || '',
          lastName: session.user.lastName || '',
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          expiresAt: session.expiresAt,
        }

        const token = randomBytes(16).toString('hex')
        const expiresAt = Date.now() + SESSION_TRANSFER_TTL_MS

        await serverConvex.mutation('auth/sessionTransfer:storeToken', {
          serverSecret: getInternalApiSecret(),
          token,
          codeChallenge: authState.codeChallenge,
          data: encryptSessionTransferPayload(JSON.stringify(authData)),
          expiresAt,
        })

        logger.info('[Auth] Created mobile session transfer token', {
          userId: session.user.id,
          tokenHashPrefix: hashTransferTokenForLog(token),
          expiresAt,
        })

        return finish(NextResponse.redirect(`overlay://auth/transfer?token=${token}`))
      } catch (mobileError) {
        logger.error('[Auth] Failed to generate mobile transfer token:', mobileError)
        // Fall through to redirect to the page which shows a user-friendly error
      }
    }

    return finish(NextResponse.redirect(new URL(redirectTo, getBaseUrl())))
  } catch (error) {
    unstable_rethrow(error)
    logger.error('[Auth] Callback error:', error)
    return NextResponse.redirect(`${getBaseUrl()}/auth/sign-in?error=Authentication failed`)
  }
}
