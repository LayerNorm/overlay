/**
 * Fetches the Convex token for the signed-in user. `onFailure` runs when no token could be had for that user (network
 * error, timeout, server error), so the caller can try again: Convex asks a fetcher once and then stays signed out.
 */
export function createNativeConvexTokenFetcher(
  userId: string | null,
  refreshSession: () => Promise<void>,
  onFailure?: () => void,
  initialToken?: { current: InitialConvexToken | null },
) {
  const flights = new Map<boolean, Promise<string | null>>()
  return ({ forceRefreshToken }: { forceRefreshToken: boolean }): Promise<string | null> => {
    if (!userId) return Promise.resolve(null)
    // The token the server rendered into the page answers Convex's first request, so live queries start without a
    // token round trip. The holder is shared by every fetcher of this identity, so it is used once, ever; only for
    // its own user, and only while it has time left.
    const seeded = initialToken?.current?.userId === userId ? initialToken.current.token : null
    if (initialToken) initialToken.current = null
    if (!forceRefreshToken && seeded && tokenHasTimeLeft(seeded)) return Promise.resolve(seeded)
    const pending = flights.get(forceRefreshToken)
    if (pending) return pending
    const run = async () => {
      if (forceRefreshToken) await refreshSession()
      const options: RequestInit = { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(30_000) }
      let response = await fetch('/api/auth/convex-token', options)
      if (response.status === 401 && !forceRefreshToken) {
        await refreshSession()
        response = await fetch('/api/auth/convex-token', { ...options, signal: AbortSignal.timeout(30_000) })
      }
      if (!response.ok) return null
      const data = await response.json() as { token?: unknown; userId?: unknown }
      if (data.userId !== userId) return null
      return typeof data.token === 'string' ? data.token.trim() || null : null
    }
    const request = run().catch(() => null).then((token) => {
      if (token === null) onFailure?.()
      return token
    })
    flights.set(forceRefreshToken, request)
    void request.then(() => { if (flights.get(forceRefreshToken) === request) flights.delete(forceRefreshToken) })
    return request
  }
}

/** A Convex token the server read for the signed-in user while rendering the page. */
export type InitialConvexToken = { userId: string; token: string }

const MIN_TOKEN_LIFETIME_MS = 60_000

/** Whether a JWT's `exp` is at least a minute away. Unreadable tokens count as expired, so they are fetched again. */
export function tokenHasTimeLeft(token: string, now = Date.now()): boolean {
  try {
    const payload = token.split('.')[1]
    if (!payload) return false
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown }
    return typeof json.exp === 'number' && json.exp * 1000 - now >= MIN_TOKEN_LIFETIME_MS
  } catch {
    return false
  }
}
