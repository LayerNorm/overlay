import type { AuthSession } from '@/shared/auth/session-types'
import { createSession } from './workos-auth'

// Called only after successful PKCE exchange or refresh. Never promote bearer
// credentials on ordinary API requests to signed-in web sessions.
export async function saveCliSession(request: Request, session: AuthSession) {
  if (
    request.headers.get('x-overlay-cli-session') !== '1' ||
    request.headers.has('origin') ||
    request.headers.has('sec-fetch-site')
  )
    return
  await createSession(session)
}
