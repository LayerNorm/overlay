import 'server-only'

import {
  consumeAuthorizationState,
  getBaseUrl,
  getWebAuthFlowProvider,
  MOBILE_AUTH_REDIRECT_PATH,
  normalizeAuthRedirect,
  normalizeCodeChallenge,
  type AuthUiOptions,
  type EmailCodeResult,
  type NativeAuthProvider,
  type PasswordAuthResult,
  type PublicSsoProvider,
} from '@/server/auth/web-auth-flow'
import type { AuthSession, AuthUser } from '@/shared/auth/session-types'
import type { NextResponse } from 'next/server'

export {
  consumeAuthorizationState,
  getBaseUrl,
  MOBILE_AUTH_REDIRECT_PATH,
  normalizeAuthRedirect,
  normalizeCodeChallenge,
}
export type { AuthUiOptions, PublicSsoProvider }

export function getAuthUiOptions(): AuthUiOptions {
  return getWebAuthFlowProvider().getOptions()
}

export async function getAuthorizationRedirectResponse(
  request: Request,
  provider: PublicSsoProvider,
  options: {
    redirectUri?: string
    forceSignIn?: boolean
    codeChallenge?: string | null
  } = {},
): Promise<NextResponse> {
  return getWebAuthFlowProvider().startSso(request, { provider, ...options })
}

export async function getNativeAuthorizationUrl(
  provider: NativeAuthProvider,
  options: {
    redirectUri: string
    codeChallenge: string
    state: string
    forceSignIn?: boolean
  },
): Promise<string> {
  return getWebAuthFlowProvider().getNativeAuthorizationUrl(provider, options)
}

export async function authenticateNativeWithCode(
  code: string,
  codeVerifier: string,
): Promise<AuthSession> {
  return getWebAuthFlowProvider().authenticateNativeWithCode(code, codeVerifier)
}

export async function authenticateWithPassword(
  email: string,
  password: string,
): Promise<PasswordAuthResult> {
  return getWebAuthFlowProvider().signInWithPassword(email, password)
}

export async function sendSignInCode(email: string): Promise<EmailCodeResult> {
  return getWebAuthFlowProvider().sendSignInCode(email)
}

export async function signInWithEmailCode(email: string, code: string): Promise<EmailCodeResult> {
  return getWebAuthFlowProvider().signInWithEmailCode(email, code)
}

export async function handleCallback(
  code: string,
): Promise<{ success: boolean; user?: AuthUser; error?: string }> {
  return getWebAuthFlowProvider().handleCallback(code)
}

export async function sendPasswordResetEmail(
  email: string,
): Promise<{ success: boolean; error?: string }> {
  return getWebAuthFlowProvider().sendPasswordResetEmail(email)
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<{ success: boolean; error?: string }> {
  return getWebAuthFlowProvider().resetPassword(token, newPassword)
}

export function readEmailVerificationTicket(value: string) {
  return getWebAuthFlowProvider().readEmailVerificationTicket(value)
}

export async function verifyEmail(
  userId: string,
  code: string,
): Promise<{ success: boolean; error?: string }> {
  return getWebAuthFlowProvider().verifyEmail(userId, code)
}

export async function resendVerificationEmail(
  userId: string,
): Promise<{ success: boolean; error?: string }> {
  return getWebAuthFlowProvider().resendVerificationEmail(userId)
}

export async function refreshSessionFromRefreshToken(
  refreshToken: string,
  expectedUserId?: string,
): Promise<AuthSession | null> {
  return getWebAuthFlowProvider().refreshSessionFromRefreshToken(refreshToken, expectedUserId)
}

export async function refreshSessionFromRefreshTokenResult(
  refreshToken: string,
  expectedUserId?: string,
) {
  return getWebAuthFlowProvider().refreshSessionFromRefreshTokenResult(
    refreshToken,
    expectedUserId,
  )
}
