export type PasswordResetFailure = {
  providerCode: string | null
  providerStatus: number | null
  /** True when the reset could not be attempted for anyone, so saying so reveals nothing about the account. */
  serviceUnavailable: boolean
}

/**
 * Separates "WorkOS is failing" from "WorkOS refused this address". Only the
 * first may be shown to the visitor: the second would reveal who has an account.
 */
export function classifyPasswordResetFailure(error: unknown): PasswordResetFailure {
  const candidate = (error && typeof error === 'object' ? error : {}) as { code?: unknown; status?: unknown }
  const providerStatus = typeof candidate.status === 'number' ? candidate.status : null
  return {
    providerCode: typeof candidate.code === 'string' ? candidate.code : null,
    providerStatus,
    serviceUnavailable:
      providerStatus === null || providerStatus === 401 || providerStatus === 429 || providerStatus >= 500,
  }
}
