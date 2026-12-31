import { NextRequest, NextResponse } from 'next/server'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
  'Referrer-Policy': 'no-referrer',
} as const

/** What the Slack and GitHub sign-ins say on the way back. */
const RESULTS = ['slack', 'slackError', 'github', 'githubError'] as const

/**
 * Where a Slack or GitHub sign-in started on the phone comes back to. It hands the outcome to the app, which closes the
 * browser. Only the outcome's short code is passed on, and it always goes to the app: nothing here chooses the address.
 */
export function GET(request: NextRequest) {
  const callback = new URL('overlay://connected')
  for (const key of RESULTS) {
    const value = request.nextUrl.searchParams.get(key)
    if (value && /^[a-z_]{1,40}$/.test(value)) callback.searchParams.set(key, value)
  }
  return NextResponse.redirect(callback, { headers: NO_STORE_HEADERS })
}
