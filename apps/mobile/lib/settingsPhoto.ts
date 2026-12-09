/**
 * An image source for an identity picture (account photo, member photo,
 * workspace icon). Relative URLs resolve against the app's origin, and only
 * that origin's `/api/` routes get the bearer token: those serve private
 * images, while provider photos (WorkOS, Google) are public.
 */
export function identityImageSource(
  url: string | null | undefined,
  baseUrl: string,
  accessToken?: string,
): { uri: string; headers?: Record<string, string> } | null {
  if (!url) return null
  try {
    const resolved = new URL(url, baseUrl)
    if (resolved.protocol !== 'https:' || resolved.username || resolved.password) return null
    const ownApi = resolved.origin === new URL(baseUrl).origin && resolved.pathname.startsWith('/api/')
    return {
      uri: resolved.href,
      ...(ownApi && accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
    }
  } catch {
    return null
  }
}

export function accountPhotoSource(
  photoUrl: string | null | undefined,
  baseUrl: string,
  accessToken?: string,
) {
  const source = identityImageSource(photoUrl, baseUrl, accessToken)
  return source ? { photoUrl: source.uri, headers: source.headers } : null
}

/** Up to two initials, for an avatar with no picture. */
export function identityInitials(name: string, fallback = 'U'): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || fallback
  )
}
