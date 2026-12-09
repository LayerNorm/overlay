import { NextResponse, type NextRequest } from 'next/server'
import { unstable_rethrow } from 'next/navigation'
import { getOverlaySession } from '@/server/auth/session'
import { resolveSignedInLandingHref } from '@/server/app/landing'
import { ROOT_APP_FALLBACK_DESTINATION } from '@/shared/auth/root-entry'
import { DESKTOP_HOME_PATH, isOverlayDesktopUserAgent } from '@/shared/auth/desktop-home'
import { LANDING_SCOPE_COOKIE } from '@/shared/workspaces/constants'
import { sameOriginPathUrl } from '@/shared/security/safe-url'

const NO_STORE = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }

/**
 * The signed-in entry. The proxy sends `/` and `/app` here when a session cookie is present, so the browser gets one
 * HTTP redirect straight to its page instead of loading the `/app` shell only to be redirected twice from the client.
 * Anything unexpected goes to Agents, which renders as before and recovers the session itself.
 */
export async function GET(request: NextRequest) {
  let destination = ROOT_APP_FALLBACK_DESTINATION
  try {
    const session = await getOverlaySession(request, { refresh: true })
    // An expired session on `/` is a signed-out visitor: the marketing page, as `/` sends any guest.
    if (!session?.user && request.nextUrl.searchParams.get('from') === 'root') destination = '/home'
    // The desktop app with an expired session gets its own signed-out home, not the guest workspace.
    if (!session?.user && isOverlayDesktopUserAgent(request.headers.get('user-agent'))) destination = DESKTOP_HOME_PATH
    if (session?.user) {
      destination = await resolveSignedInLandingHref(
        session.user.id,
        request.cookies.get(LANDING_SCOPE_COOKIE)?.value,
      )
    }
  } catch (error) {
    unstable_rethrow(error)
  }
  return NextResponse.redirect(sameOriginPathUrl(request.url, destination, ROOT_APP_FALLBACK_DESTINATION), {
    status: 307,
    headers: NO_STORE,
  })
}
