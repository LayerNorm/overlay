import { useAuth } from '../contexts/AuthContext'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { api } from '../services/convexClient'
import { AUTH_BASE_URL } from '../services/appConfig'
import { identityImageSource } from '../lib/settingsPhoto'
import { useLiveResource } from './useLiveResource'

/**
 * The signed-in person's name and picture, as web shows them: the account's
 * uploaded photo first, then the sign-in provider's picture.
 */
export function useAccountIdentity() {
  const { user, session } = useAuth()
  const ready = useNativeDataReady()
  const profile = useLiveResource(api.auth.accountBrowse.identity, ready && user ? {} : null, user?.id)
  const name =
    profile.data?.displayNameOverride ||
    [user?.firstName, user?.lastName].filter(Boolean).join(' ') ||
    (profile.data?.email ? profile.data.displayName : '') ||
    user?.email ||
    'Account'
  const photo = identityImageSource(
    profile.data?.photoUrl ?? user?.profilePictureUrl,
    AUTH_BASE_URL,
    session?.accessToken,
  )
  return { name, email: profile.data?.email || user?.email || '', photo }
}
