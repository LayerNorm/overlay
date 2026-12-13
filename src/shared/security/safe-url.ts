const SAFE_WEB_PROTOCOLS = new Set(['http:', 'https:'])

export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    return SAFE_WEB_PROTOCOLS.has(parsed.protocol) ? parsed.toString() : null
  } catch {
    return null
  }
}

export function isSafeHttpUrl(raw: unknown): raw is string {
  return safeHttpUrl(raw) !== null
}

const SENSITIVE_QUERY_KEYS = [
  'access_token',
  'apikey',
  'api_key',
  'auth',
  'authorization',
  'code',
  'desktop_code_challenge',
  'id_token',
  'key',
  'refresh_token',
  'session_id',
  'state',
  'token',
]

function shouldRedactQueryKey(key: string): boolean {
  const normalized = key.trim().toLowerCase()
  return SENSITIVE_QUERY_KEYS.some((sensitive) => normalized === sensitive || normalized.includes(sensitive))
}

export function redactUrlForTelemetry(raw: string): string {
  try {
    const parsed = new URL(raw, typeof window !== 'undefined' ? window.location.origin : 'https://overlay.works')
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (shouldRedactQueryKey(key)) {
        parsed.searchParams.set(key, '[redacted]')
      }
    }
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return raw.split('?')[0]?.split('#')[0] ?? raw
  }
}

/** A page name such as `sign-in`. Record IDs, tokens and UUIDs have digits, capitals, underscores or long runs. */
const PAGE_NAME = /^[a-z]{1,24}(?:-[a-z]{1,24})*$/

/**
 * Keeps route-level analytics useful without exporting workspaces, share tokens, record IDs, or user-controlled path
 * segments: `/app/w/<workspace>/agents` becomes `/app/w/:workspace/agents`.
 */
export function routeForTelemetry(pathname: string): string {
  const safePath = pathname.split('?')[0]?.split('#')[0] ?? ''
  const segments = safePath.split('/').map((segment, index, all) => {
    if (segment && /^\/(?:app\/)?w$/.test(all.slice(0, index).join('/'))) return ':workspace'
    if (!segment || PAGE_NAME.test(segment)) return segment
    return ':id'
  })
  const route = segments.join('/') || '/'
  return route.length <= 256 ? route : '/:redacted'
}

/** Removes private thread IDs (`PRIVATE_THREAD_PREFIX`), even ones that were cut short. */
export function redactPrivateThreadIds(value: string): string {
  return value.replace(/private_[a-z0-9]+/gi, '[private thread]')
}

/** Share links carry their access token in the path: `/share/c/<token>`, `/share/f/<token>`, `/api/share/file/<token>`. Route placeholders such as `:token` and `[token]` stay. */
const SHARE_TOKEN_PATH = /((?:\/|%2F)(?:api(?:\/|%2F))?share(?:\/|%2F)(?:c|f|file)(?:\/|%2F))(?![:[])(?:(?!%2F)[^/?#\s"'<>\\])+/gi
export function redactShareTokens(value: string): string {
  return value.replace(SHARE_TOKEN_PATH, '$1[redacted]')
}

const CAMPAIGN_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']
const IN_APP_PATH = /^\/(?:app|w|account|share|oauth)(?:\/|$)/

/**
 * The only form of a page address that may go to an analytics provider: the route with its IDs removed. Outside the
 * app, marketing campaign values stay. Every other query value and the hash go. Null when it isn't a web address.
 */
export function telemetryUrl(raw: string): string | null {
  const safe = safeHttpUrl(raw)
  if (!safe) return null
  const source = new URL(safe)
  const clean = new URL(source.origin)
  clean.pathname = routeForTelemetry(source.pathname)
  if (!IN_APP_PATH.test(source.pathname)) {
    for (const key of CAMPAIGN_PARAMS) {
      const value = source.searchParams.get(key)
      if (value) clean.searchParams.set(key, redactPrivateThreadIds(value.slice(0, 100)))
    }
  }
  return clean.toString()
}

/** The site a visit came from, without the page. Values that aren't addresses, such as PostHog's `$direct`, stay. */
export function telemetryReferrer(raw: string): string {
  const safe = safeHttpUrl(raw)
  return safe ? `${new URL(safe).origin}/` : redactPrivateThreadIds(raw)
}

export function sameOriginPathUrl(baseUrl: string, candidate: unknown, fallbackPath = '/account'): string {
  const base = new URL(baseUrl)
  const raw = typeof candidate === 'string' && candidate.trim() ? candidate.trim() : fallbackPath
  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return new URL(fallbackPath, base).toString()
  }
  const resolved = new URL(raw, base)
  if (resolved.origin !== base.origin) {
    return new URL(fallbackPath, base).toString()
  }
  return resolved.toString()
}
