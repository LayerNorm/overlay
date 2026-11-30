import 'server-only'

import {
  decryptSessionTransferPayload,
  encryptSessionTransferPayload,
} from './session-transfer-crypto'

const PURPOSE = 'native-account-deletion'
export const ACCOUNT_DELETION_PROOF_TTL_MS = 5 * 60_000

/**
 * Proof that this person just finished a sign-in, for deleting their account from a native app.
 * Only the one-use authorization-code exchange issues it. A fresh access token is not enough,
 * because refreshing a stolen session also makes one.
 */
export function createAccountDeletionProof(userId: string, now = Date.now()): string {
  return encryptSessionTransferPayload(
    JSON.stringify({ purpose: PURPOSE, userId, expiresAt: now + ACCOUNT_DELETION_PROOF_TTL_MS }),
  )
}

export function isValidAccountDeletionProof(
  proof: unknown,
  userId: string,
  now = Date.now(),
): boolean {
  if (typeof proof !== 'string' || !proof || proof.length > 2_000) return false
  try {
    const value = JSON.parse(decryptSessionTransferPayload(proof)) as Record<string, unknown>
    return (
      value.purpose === PURPOSE &&
      value.userId === userId &&
      typeof value.expiresAt === 'number' &&
      value.expiresAt > now &&
      value.expiresAt <= now + ACCOUNT_DELETION_PROOF_TTL_MS
    )
  } catch (_error) {
    return false
  }
}
