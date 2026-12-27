type ProviderError = { code?: string; errors?: unknown }

const EXPIRED = 'This link has expired or was already used. Ask for a new one.'
const FALLBACK = 'We could not save that password. Please try again.'

/** Say what to change, in plain words. Never pass on the provider's own message: it can repeat the reset token. */
export function passwordResetErrorMessage(error: unknown): string {
  const { code, errors } = (error ?? {}) as ProviderError
  if (code?.startsWith('password_reset_token')) return EXPIRED
  const reasons = Array.isArray(errors) ? (errors as { code?: unknown; minimum_length?: unknown }[]) : []
  const tooShort = reasons.find((reason) => reason?.code === 'password_too_short')
  if (tooShort) return `Use at least ${typeof tooShort.minimum_length === 'number' ? tooShort.minimum_length : 10} characters.`
  if (reasons.some((reason) => reason?.code === 'password_too_weak')) {
    return 'That password is too easy to guess. Try a few unrelated words.'
  }
  if (reasons.some((reason) => String(reason?.code).includes('pwned') || String(reason?.code).includes('breach'))) {
    return 'That password has appeared in a data leak. Choose a different one.'
  }
  return FALLBACK
}
