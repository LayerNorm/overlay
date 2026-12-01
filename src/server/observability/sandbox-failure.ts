/** The step of stopping and deleting a machine that failed. */
export type SandboxFailureStep = 'reconnect' | 'stop' | 'confirm_stop' | 'delete'

/**
 * Why a machine request failed, safe to log. `failureCode` is always one of the codes below: a provider's own codes
 * and messages can hold private details, so they are never copied. These names also avoid the words the logger hides,
 * such as `error` and `reason`.
 */
export type SandboxFailure = { failureCode: string; failureStatus?: number; failureStep?: SandboxFailureStep }

const CODE_BY_STATUS: Record<number, string> = {
  400: 'bad_request', 401: 'unauthorized', 402: 'payment_required', 403: 'forbidden', 404: 'not_found', 408: 'timeout',
  409: 'conflict', 410: 'gone', 422: 'bad_request', 423: 'locked', 429: 'rate_limited',
}

/** Codes our own sandbox runtimes set. */
const OWN_CODES = new Set([
  'box_error', 'invalid_json_response', 'invalid_usage_response', 'poll_timeout', 'timeout_invalid', 'unsupported',
  'usage_incomplete', 'usage_invalid', 'usage_unavailable',
])

const CODE_BY_NAME: Record<string, string> = {
  AbortError: 'timeout', AuthenticationError: 'unauthorized', NotFoundError: 'not_found', RateLimitError: 'rate_limited',
  SyntaxError: 'invalid_json_response', TimeoutError: 'timeout',
}

function statusOf(error: object): number | undefined {
  const status = 'status' in error ? error.status : undefined
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined
}

function codeOf(error: Error, status: number | undefined): string {
  const code = 'code' in error ? error.code : undefined
  if (typeof code === 'string' && OWN_CODES.has(code)) return code
  if (error.message === 'SANDBOX_STOP_NOT_CONFIRMED') return 'stop_not_confirmed'
  if (error.message.endsWith('is not configured')) return 'not_configured'
  if (status !== undefined) return CODE_BY_STATUS[status] ?? (status >= 500 ? 'provider_unavailable' : 'request_refused')
  if (Object.hasOwn(CODE_BY_NAME, error.name)) return CODE_BY_NAME[error.name]!
  return error instanceof TypeError && error.message === 'fetch failed' ? 'network' : 'unknown'
}

export function sandboxFailure(error: unknown, failureStep?: SandboxFailureStep): SandboxFailure {
  const step = failureStep ? { failureStep } : {}
  if (!(error instanceof Error)) return { failureCode: 'unknown', ...step }
  const failureStatus = statusOf(error)
  return { failureCode: codeOf(error, failureStatus), ...(failureStatus === undefined ? {} : { failureStatus }), ...step }
}
