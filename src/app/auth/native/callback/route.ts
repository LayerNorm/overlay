import { NextRequest, NextResponse } from 'next/server'
import { isValidNativeAuthCode, isValidNativeAuthState } from '@/server/auth/native-auth-validation'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
  'Referrer-Policy': 'no-referrer',
} as const

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const error = request.nextUrl.searchParams.get('error')
  const errorDescription = request.nextUrl.searchParams.get('error_description')

  // The CLI binds an ephemeral IPv4 loopback listener before starting PKCE.
  // Never accept a hostname, scheme, path or arbitrary return URL from state.
  const port = Number(/^cli_([1-9][0-9]{3,4})_[A-Za-z0-9_-]{43}$/.exec(state ?? '')?.[1])
  const cli = port >= 1024 && port <= 65535
  const callback = new URL(cli ? `http://127.0.0.1:${port}/callback` : 'overlay://auth/callback')
  if (cli && state) callback.searchParams.set('state', state)
  if (error) {
    callback.searchParams.set(
      'error',
      /^[A-Za-z0-9._~-]{1,128}$/.test(error) ? error : 'authorization_failed',
    )
    if (errorDescription) {
      callback.searchParams.set('error_description', errorDescription.slice(0, 512))
    }
  } else if (isValidNativeAuthCode(code) && isValidNativeAuthState(state)) {
    callback.searchParams.set('code', code)
    callback.searchParams.set('state', state)
  } else {
    callback.searchParams.set('error', 'invalid_callback')
  }

  return NextResponse.redirect(callback, { headers: NO_STORE_HEADERS })
}
