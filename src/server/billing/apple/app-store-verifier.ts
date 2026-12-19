import 'server-only'

import {
  Environment,
  SignedDataVerifier,
  VerificationException,
  VerificationStatus,
  type JWSRenewalInfoDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from '@apple/app-store-server-library'
import { APPLE_ROOT_CERTIFICATES } from './apple-root-certificates'
import type { AppleTransaction } from './app-store-subscriptions'

export const APPLE_BUNDLE_ID = 'com.layernorm.overlay-mobile'
export const APPLE_APP_ID = 6765998182

/**
 * Checks App Store signatures against Apple's root certificate. Production comes first; TestFlight and App Review
 * purchases are signed for the sandbox, so a sandbox signature is accepted too. Only builds of this app can make them.
 */
export type AppStoreVerifier = {
  verifyTransaction(signedTransaction: string): Promise<AppleTransaction>
  verifyNotification(signedPayload: string): Promise<ResponseBodyV2DecodedPayload>
  verifyRenewalInfo(signedRenewalInfo: string): Promise<JWSRenewalInfoDecodedPayload>
}

let verifiers: SignedDataVerifier[] | undefined

function allVerifiers() {
  verifiers ??= [
    new SignedDataVerifier(APPLE_ROOT_CERTIFICATES, true, Environment.PRODUCTION, APPLE_BUNDLE_ID, APPLE_APP_ID),
    new SignedDataVerifier(APPLE_ROOT_CERTIFICATES, true, Environment.SANDBOX, APPLE_BUNDLE_ID),
  ]
  return verifiers
}

async function verifyEither<T>(run: (verifier: SignedDataVerifier) => Promise<T>): Promise<T> {
  const [production, sandbox] = allVerifiers()
  try {
    return await run(production!)
  } catch (error) {
    if (error instanceof VerificationException && error.status === VerificationStatus.INVALID_ENVIRONMENT) {
      return await run(sandbox!)
    }
    throw error
  }
}

export function toAppleTransaction(payload: Awaited<ReturnType<SignedDataVerifier['verifyAndDecodeTransaction']>>): AppleTransaction {
  if (!payload.originalTransactionId || !payload.transactionId || !payload.productId
    || payload.purchaseDate === undefined || payload.expiresDate === undefined) {
    throw new Error('apple_incomplete_transaction')
  }
  return {
    originalTransactionId: payload.originalTransactionId,
    transactionId: payload.transactionId,
    productId: payload.productId,
    purchaseDate: payload.purchaseDate,
    expiresDate: payload.expiresDate,
    ...(payload.revocationDate === undefined ? {} : { revocationDate: payload.revocationDate }),
    ...(payload.appAccountToken ? { appAccountToken: payload.appAccountToken } : {}),
    ...(payload.signedDate === undefined ? {} : { signedDate: payload.signedDate }),
  }
}

export const appStoreVerifier: AppStoreVerifier = {
  verifyTransaction: async (signed) => toAppleTransaction(await verifyEither((v) => v.verifyAndDecodeTransaction(signed))),
  verifyNotification: (signed) => verifyEither((v) => v.verifyAndDecodeNotification(signed)),
  verifyRenewalInfo: (signed) => verifyEither((v) => v.verifyAndDecodeRenewalInfo(signed)),
}
