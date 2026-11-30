import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  ACCOUNT_DELETION_PROOF_TTL_MS,
  createAccountDeletionProof,
  isValidAccountDeletionProof,
} from './account-deletion-proof'
import { encryptSessionTransferPayload } from './session-transfer-crypto'

process.env.SESSION_TRANSFER_KEY = 'account-deletion-proof-test-key-0123456789'

test('a proof works only for its own user and only for five minutes', () => {
  const now = 1_000_000
  const proof = createAccountDeletionProof('user-1', now)
  assert.equal(isValidAccountDeletionProof(proof, 'user-1', now), true)
  assert.equal(isValidAccountDeletionProof(proof, 'user-2', now), false)
  assert.equal(isValidAccountDeletionProof(proof, 'user-1', now + ACCOUNT_DELETION_PROOF_TTL_MS), false)
  assert.equal(isValidAccountDeletionProof(proof, 'user-1', now - 1), false)
})

test('missing, changed and other encrypted session payloads are refused', () => {
  const proof = createAccountDeletionProof('user-1')
  const otherPayload = encryptSessionTransferPayload(
    JSON.stringify({ userId: 'user-1', expiresAt: Date.now() + 1_000 }),
  )
  for (const value of [undefined, null, '', {}, 'a.b.c', `x${proof}`, 'a'.repeat(3_000), otherPayload]) {
    assert.equal(isValidAccountDeletionProof(value, 'user-1'), false)
  }
})

test('only a code exchange issues a proof, never a refresh', () => {
  const read = (path: string) => readFileSync(new URL(`../../app/api/auth/native/${path}/route.ts`, import.meta.url), 'utf8')
  assert.match(read('exchange'), /createAccountDeletionProof/)
  assert.doesNotMatch(read('refresh'), /createAccountDeletionProof/)
})
