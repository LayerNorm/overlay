/** Renew this long before the end, so a request never arrives with a token that just ran out. */
const EARLY_MS = 60_000

let clockOffset = 0

function claims(token: string): { iat?: number; exp?: number } {
  try {
    const body = token.split('.')[1]
    return body ? (JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as { iat?: number; exp?: number }) : {}
  } catch {
    return {}
  }
}

/** Call with a token the server has just issued: a phone whose clock is wrong must not see every token as expired. */
export function noteNewAccessToken(token: string, now = Date.now()): void {
  const { iat } = claims(token)
  const offset = typeof iat === 'number' ? iat * 1000 - now : 0
  clockOffset = Math.abs(offset) > 30_000 ? offset : 0
}

type Held = { accessToken: string; expiresAt?: number }

/**
 * When the access token runs out, from the token itself. A session's own `expiresAt` is when the whole sign-in ends,
 * weeks later, so it only counts for tokens that don't say.
 */
export function accessTokenExpiresAt(session: Held): number {
  const { exp } = claims(session.accessToken)
  return typeof exp === 'number' ? exp * 1000 - clockOffset : (session.expiresAt ?? 0)
}

export function isAccessTokenFresh(session: Held, now = Date.now()): boolean {
  return accessTokenExpiresAt(session) > now + EARLY_MS
}
