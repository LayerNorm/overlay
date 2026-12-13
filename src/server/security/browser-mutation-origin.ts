import 'server-only'

import { NextResponse, type NextRequest } from 'next/server'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

type BrowserMutationAuth = {
  authType: 'session' | 'api-key' | 'service' | 'access-token'
}

function canonicalOriginFromUrl(canonicalAppUrl?: string): string | null {
  if (!canonicalAppUrl) return null
  try {
    return new URL(canonicalAppUrl).origin
  } catch (_error) {
    return null
  }
}

function invalidRequestOriginResponse(): NextResponse {
  return NextResponse.json(
    { error: 'Invalid request origin' },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}

/**
 * Cookie-authenticated browser mutations must come from this application. API-key,
 * service, and bearer-token callers are intentionally unaffected: they do not rely
 * on a browser session cookie and already prove possession of a credential.
 */
export function rejectCrossSiteBrowserMutation(
  request: NextRequest,
  auth: BrowserMutationAuth,
  canonicalAppUrl?: string,
): NextResponse | null {
  if (auth.authType !== 'session' || SAFE_METHODS.has(request.method.toUpperCase())) {
    return null
  }

  const origin = request.headers.get('origin')
  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase()
  const canonicalOrigin = canonicalOriginFromUrl(canonicalAppUrl)
  const originMatchesApp = origin === null ||
    origin === request.nextUrl.origin ||
    origin === canonicalOrigin
  if (
    fetchSite === 'cross-site' ||
    !originMatchesApp
  ) {
    return invalidRequestOriginResponse()
  }

  return null
}

export function rejectNonSameOriginRequest(
  request: NextRequest,
  canonicalAppUrl?: string,
): NextResponse | null {
  const origin = request.headers.get('origin')
  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase() ?? null
  const canonicalOrigin = canonicalOriginFromUrl(canonicalAppUrl)
  const originMatchesApp =
    origin !== null &&
    (origin === request.nextUrl.origin || origin === canonicalOrigin)

  if (!originMatchesApp || (fetchSite !== null && fetchSite !== 'same-origin')) {
    return invalidRequestOriginResponse()
  }

  return null
}
