import 'server-only'

import { logger } from '@/server/observability/logger'

export const AUTH_STATE_MAX_AGE_SECONDS = 60 * 10
const AUTH_STATE_CLOCK_SKEW_MS = 60_000

export type AuthorizationState = {
  codeChallenge?: string
  issuedAt: number
  nonce: string
  redirectTo: string
}

export type AuthorizationStateNonceConsumer = (args: {
  nonce: string
  expiresAt: number
}) => Promise<boolean>

export function normalizeCodeChallenge(codeChallenge?: string | null): string | null {
  if (codeChallenge == null) return null
  const trimmed = codeChallenge.trim()
  if (!trimmed) return null
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(trimmed)) {
    return null
  }
  return trimmed
}

export function parseAuthorizationStatePayload(
  decoded: string,
  now = Date.now(),
): AuthorizationState | null {
  try {
    const parsed = JSON.parse(decoded) as Partial<AuthorizationState>
    if (typeof parsed.nonce !== 'string' || !parsed.nonce.trim()) return null
    if (typeof parsed.redirectTo !== 'string' || !parsed.redirectTo.trim()) return null
    if (typeof parsed.issuedAt !== 'number' || !Number.isFinite(parsed.issuedAt)) return null
    if (parsed.issuedAt > now + AUTH_STATE_CLOCK_SKEW_MS) return null
    if (now - parsed.issuedAt > AUTH_STATE_MAX_AGE_SECONDS * 1000) return null
    if (parsed.codeChallenge !== undefined && normalizeCodeChallenge(parsed.codeChallenge) === null) {
      return null
    }

    return {
      nonce: parsed.nonce,
      redirectTo: parsed.redirectTo,
      issuedAt: parsed.issuedAt,
      ...(parsed.codeChallenge ? { codeChallenge: parsed.codeChallenge } : {}),
    }
  } catch (_error) {
    return null
  }
}

export async function validateAndConsumeAuthorizationState(
  decoded: string,
  consumeNonce: AuthorizationStateNonceConsumer,
  now = Date.now(),
): Promise<AuthorizationState | null> {
  const state = parseAuthorizationStatePayload(decoded, now)
  if (!state) return null

  try {
    const consumed = await consumeNonce({
      nonce: state.nonce,
      expiresAt: state.issuedAt + AUTH_STATE_MAX_AGE_SECONDS * 1000,
    })
    return consumed ? state : null
  } catch (_error) {
    logger.warn('Authorization state nonce consumption failed', {
      event: 'authorization_state_nonce_consumption_failed',
    })
    return null
  }
}
