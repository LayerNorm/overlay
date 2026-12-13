import 'server-only'

import {
  DEFAULT_AUTH_REDIRECT,
  DESKTOP_AUTH_REDIRECT_URI,
  SESSION_TRANSFER_DEEP_LINK_PREFIX,
} from '@/shared/auth/auth-constants'

export const MOBILE_AUTH_REDIRECT_PATH = '/auth/mobile-complete'

export function normalizeAuthRedirectForBase(
  redirectUri: string | null | undefined,
  baseUrl: string,
): string | null {
  if (redirectUri == null) {
    return DEFAULT_AUTH_REDIRECT
  }

  const trimmed = redirectUri.trim()
  if (!trimmed) {
    return DEFAULT_AUTH_REDIRECT
  }

  if (trimmed === DESKTOP_AUTH_REDIRECT_URI || trimmed.startsWith(`${SESSION_TRANSFER_DEEP_LINK_PREFIX}?`)) {
    return MOBILE_AUTH_REDIRECT_PATH
  }

  if (/[\\\u0000-\u001F\u007F]/.test(trimmed)) {
    return null
  }

  if (!trimmed.startsWith('/') && !URL.canParse(trimmed)) {
    return null
  }

  let base: URL
  let candidate: URL
  try {
    base = new URL(baseUrl)
    candidate = new URL(trimmed, base)
  } catch (_error) {
    return null
  }

  if (candidate.origin !== base.origin) {
    return null
  }

  const path = candidate.pathname + candidate.search + candidate.hash
  if (path.startsWith('//')) {
    return null
  }

  return path || DEFAULT_AUTH_REDIRECT
}
