import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ROOT_APP_FALLBACK_DESTINATION } from '@/shared/auth/root-entry'
import { getOverlaySession } from '@/server/auth/session'
import { resolveSignedInLandingHref } from '@/server/app/landing'
import { LANDING_SCOPE_COOKIE } from '@/shared/workspaces/constants'

/**
 * Opens the first page in the person's sidebar; Agents when they never arranged it or the read fails. Signed-in
 * requests normally never reach this page: the proxy sends them to `/api/auth/landing`, which redirects over HTTP.
 */
export default async function AppPage() {
  let destination = ROOT_APP_FALLBACK_DESTINATION
  try {
    const session = await getOverlaySession()
    if (session?.user) {
      destination = await resolveSignedInLandingHref(session.user.id, (await cookies()).get(LANDING_SCOPE_COOKIE)?.value)
    }
  } catch {
    // Agents is always a valid place to land.
  }
  redirect(destination)
}
