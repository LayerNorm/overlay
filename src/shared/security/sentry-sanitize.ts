import { redactPrivateThreadIds, redactShareTokens } from './safe-url'

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{10,}\b/g,
  /\bpk_[A-Za-z0-9_-]{10,}\b/g,
  /\brk_[A-Za-z0-9_-]{10,}\b/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\b[0-9a-f]{40,}\b/gi,
]

const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
])

const SENSITIVE_QUERY_PARAMS = new Set([
  'access_token',
  'api_key',
  'apikey',
  'auth',
  'authorization',
  'code',
  'id_token',
  'key',
  'refresh_token',
  'token',
])

const SENSITIVE_FIELD_EXACT = new Set([
  'authorization',
  'content',
  'cookie',
  'first_name',
  'last_name',
  'message',
  'name',
  'reason',
  'username',
])

const SENSITIVE_FIELD_PARTS = ['document', 'email', 'ip', 'password', 'prompt', 'token', 'useragent']

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function redactSecrets(value: string): string {
  let result = value
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED]')
  }
  return result.replace(EMAIL_PATTERN, '[REDACTED]')
}

function redactPathIds(value: string): string {
  return redactShareTokens(redactPrivateThreadIds(value))
}

function sanitizeUrl(value: string): string {
  try {
    const url = new URL(value)
    for (const key of url.searchParams.keys()) {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        url.searchParams.set(key, '[REDACTED]')
      }
    }
    return redactPathIds(redactSecrets(url.toString()))
  } catch {
    return redactPathIds(redactSecrets(value))
  }
}

function sanitizeUnknown(
  value: unknown,
  seen = new WeakMap<object, unknown>(),
  key?: string,
): unknown {
  if (key && isSensitiveField(key)) return '[REDACTED]'
  if (typeof value === 'string') {
    return redactPathIds(redactSecrets(value))
  }

  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeUnknown(entry, seen))
  }

  if (!isRecord(value)) {
    return value
  }

  if (seen.has(value)) {
    return seen.get(value)
  }

  const output: Record<string, unknown> = {}
  seen.set(value, output)

  for (const [key, entry] of Object.entries(value)) {
    output[key] = sanitizeUnknown(entry, seen, key)
  }

  return output
}

function isSensitiveField(key: string): boolean {
  const normalized = key.toLowerCase().replaceAll('-', '_')
  return SENSITIVE_FIELD_EXACT.has(normalized) || SENSITIVE_FIELD_PARTS.some((part) => normalized.includes(part))
}

export function sanitizeSentryEvent<T>(event: T): T {
  const sanitized = sanitizeUnknown(event) as T

  if (!isRecord(sanitized)) {
    return sanitized
  }

  const request = isRecord(sanitized.request) ? sanitized.request : null
  if (request) {
    if (isRecord(request.headers)) {
      for (const headerName of Object.keys(request.headers)) {
        if (SENSITIVE_HEADERS.has(headerName.toLowerCase())) {
          delete request.headers[headerName]
        }
      }
    }

    if ('cookies' in request) {
      request.cookies = '[REDACTED]'
    }

    if ('data' in request) {
      request.data = '[REDACTED]'
    }

    if (typeof request.url === 'string') {
      request.url = sanitizeUrl(request.url)
    }
  }

  const exception = isRecord(sanitized.exception) ? sanitized.exception : null
  if (exception && Array.isArray(exception.values)) {
    exception.values = exception.values.map((value) => {
      if (!isRecord(value)) return value
      return { ...value, value: '[REDACTED]' }
    })
  }

  return sanitized
}

function cleanTraceValue<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (typeof value === 'string') {
    // Sentry names the element behind a slow interaction with its labels, and a thread's row is labeled with its
    // title. Cut at the first label: a label can hold any text, so nothing after it can be told apart.
    return redactPathIds(value.replace(/\[(?:aria-label|type|name|title|alt)="[\s\S]*$/, '')) as T
  }
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return seen.get(value) as T
  if (Array.isArray(value)) {
    const output: unknown[] = []
    seen.set(value, output)
    for (const entry of value) output.push(cleanTraceValue(entry, seen))
    return output as T
  }
  // Class instances are the SDK's own objects, which are never sent.
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  const output: Record<string, unknown> = {}
  seen.set(value, output)
  for (const [key, entry] of Object.entries(value)) {
    // The SDK reads and removes this before sending. It holds live scopes, so it is passed through as it is.
    output[key] = key === 'sdkProcessingMetadata' ? entry : cleanTraceValue(entry, seen)
  }
  return output as T
}

/**
 * For `beforeSendTransaction` and `beforeSendSpan`: Sentry sends performance data without calling `beforeSend`.
 * Narrower than `sanitizeSentryEvent`, which would remove the names that make traces useful.
 */
export function sanitizeSentryTrace<T>(trace: T): T {
  return cleanTraceValue(trace)
}

export { redactSecrets }
