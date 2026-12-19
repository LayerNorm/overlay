import 'server-only'

import { APPLE_BILLING_PROVIDER, appleSubscriptionId } from '@/shared/billing/apple-plans'
import type { BillingRepository } from '../BillingRepository'
import { appAccountTokenFor, applyAppleTransaction, sameAccountToken } from './app-store-subscriptions'
import { APPLE_BUNDLE_ID, type AppStoreVerifier } from './app-store-verifier'

type Repository = Pick<BillingRepository,
  | 'getBillingAccountSubscriptionByServer'
  | 'upsertBillingAccountSubscription'
  | 'confirmBillingAccountPaidPeriod'
  | 'resolveBillingAccountIdByProviderReference'>

/**
 * App Store Server Notifications (version 2): renewals, renewal-setting changes, expiry and refunds. Each one carries
 * the subscription's latest signed transaction, which is applied like the purchase was. A subscription Overlay hasn't
 * seen yet is skipped: the app reports a new purchase itself, with the workspace it was bought for.
 */
export async function handleAppStoreNotification(args: {
  signedPayload: string
  verifier: AppStoreVerifier
  repository: Repository
  now: number
}): Promise<{ applied: boolean; reason?: string }> {
  const notification = await args.verifier.verifyNotification(args.signedPayload)
  if (notification.data?.bundleId && notification.data.bundleId !== APPLE_BUNDLE_ID) return { applied: false, reason: 'other_app' }
  const signedTransaction = notification.data?.signedTransactionInfo
  if (!signedTransaction) return { applied: false, reason: 'no_transaction' }
  const transaction = await args.verifier.verifyTransaction(signedTransaction)
  const billingAccountId = await args.repository.resolveBillingAccountIdByProviderReference({
    provider: APPLE_BILLING_PROVIDER,
    providerSubscriptionId: appleSubscriptionId(transaction.originalTransactionId),
  })
  if (!billingAccountId) return { applied: false, reason: 'unknown_subscription' }
  if (!sameAccountToken(transaction.appAccountToken, appAccountTokenFor(billingAccountId))) {
    return { applied: false, reason: 'account_token_mismatch' }
  }
  const renewal = notification.data?.signedRenewalInfo
    ? await args.verifier.verifyRenewalInfo(notification.data.signedRenewalInfo)
    : undefined
  await applyAppleTransaction({
    repository: args.repository,
    billingAccountId,
    transaction,
    ...(renewal?.autoRenewStatus === undefined ? {} : { cancelAtPeriodEnd: Number(renewal.autoRenewStatus) === 0 }),
    now: args.now,
  })
  return { applied: true }
}
