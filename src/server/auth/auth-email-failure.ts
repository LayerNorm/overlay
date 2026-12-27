export type AuthEmailFailure = {
  providerCode: string | null
  providerStatus: number | null
  /** True when the email could not be attempted for anyone, so saying so reveals nothing about the account. */
  serviceUnavailable: boolean
}

/**
 * Separates "WorkOS is failing" from "WorkOS refused this address". Only the
 * first may be shown to the visitor: the second would reveal who has an account.
 */
export function classifyAuthEmailFailure(error: unknown): AuthEmailFailure {
  const candidate = (error && typeof error === 'object' ? error : {}) as { code?: unknown; error?: unknown; status?: unknown }
  const providerStatus = typeof candidate.status === 'number' ? candidate.status : null
  const providerCode = [candidate.code, candidate.error].find((value) => typeof value === 'string') as string | undefined
  return {
    providerCode: providerCode ?? null,
    providerStatus,
    serviceUnavailable:
      // The sign-in method is switched off in WorkOS, which no address can fix.
      providerCode === 'authentication_method_not_allowed' ||
      providerStatus === null || providerStatus === 401 || providerStatus === 429 || providerStatus >= 500,
  }
}
