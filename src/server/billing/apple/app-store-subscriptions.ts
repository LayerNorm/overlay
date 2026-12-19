import 'server-only'

import { createHash } from 'node:crypto'
import {
  APPLE_BILLING_PROVIDER,
  applePlanForProduct,
  appleSubscriptionId,
} from '@/shared/billing/apple-plans'
import type { BillingRepository } from '../BillingRepository'

/** The fields of an App Store transaction (already verified as signed by Apple) that fund a workspace plan. */
export type AppleTransaction = {
  originalTransactionId: string
  transactionId: string
  productId: string
  purchaseDate: number
  expiresDate: number
  revocationDate?: number
  appAccountToken?: string
  signedDate?: number
}

/**
 * The App Store account token for a workspace billing account. The app passes it with every purchase and Apple signs
 * it into the transaction, so a purchase made for one workspace can never fund another.
 */
export function appAccountTokenFor(billingAccountId: string): string {
  const bytes = createHash('sha256').update(`overlay-apple-account:${billingAccountId}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function sameAccountToken(a: string | undefined, b: string): boolean {
  return Boolean(a) && a!.toLowerCase() === b.toLowerCase()
}

type Repository = Pick<BillingRepository,
  'getBillingAccountSubscriptionByServer' | 'upsertBillingAccountSubscription' | 'confirmBillingAccountPaidPeriod'>

/**
 * Applies one verified App Store transaction to a workspace billing account, the way a paid Stripe invoice is applied:
 * the plan is saved, then its period is funded with the plan's monthly credit. A transaction that has ended (expired
 * or refunded) ends the plan, but only when it is the plan's latest period, so restoring an old receipt never cancels
 * a live plan. Returns whether the workspace now has a live App Store plan.
 */
export async function applyAppleTransaction(args: {
  repository: Repository
  billingAccountId: string
  transaction: AppleTransaction
  cancelAtPeriodEnd?: boolean
  now: number
}): Promise<{ active: boolean }> {
  const { repository, billingAccountId, transaction: tx, now } = args
  const plan = applePlanForProduct(tx.productId)
  if (!plan) throw new Error('apple_unknown_product')
  if (!tx.appAccountToken) throw new Error('apple_missing_account_token')
  if (!Number.isSafeInteger(tx.purchaseDate) || !Number.isSafeInteger(tx.expiresDate) || tx.expiresDate <= tx.purchaseDate) {
    throw new Error('apple_invalid_period')
  }
  const subscriptionId = appleSubscriptionId(tx.originalTransactionId)
  const current = await repository.getBillingAccountSubscriptionByServer({ billingAccountId })
  const ended = tx.revocationDate !== undefined || tx.expiresDate <= now
  if (ended) {
    const latest = current?.stripeSubscriptionId === subscriptionId
      && (current.currentPeriodEnd === undefined || tx.expiresDate >= current.currentPeriodEnd)
    if (latest && current.status !== 'canceled') {
      await repository.upsertBillingAccountSubscription({
        billingAccountId,
        provider: APPLE_BILLING_PROVIDER,
        stripeSubscriptionId: subscriptionId,
        planKind: 'free',
        planAmountCents: 0,
        status: 'canceled',
        ...(tx.signedDate ? { providerEventCreatedAt: tx.signedDate } : {}),
      })
    }
    return { active: false }
  }
  await repository.upsertBillingAccountSubscription({
    billingAccountId,
    provider: APPLE_BILLING_PROVIDER,
    stripeCustomerId: tx.appAccountToken.toLowerCase(),
    stripeSubscriptionId: subscriptionId,
    stripePriceId: tx.productId,
    stripeQuantity: 1,
    planKind: 'paid',
    planAmountCents: plan.amountCents,
    planTier: plan.tier,
    status: 'active',
    currentPeriodStart: tx.purchaseDate,
    currentPeriodEnd: tx.expiresDate,
    ...(args.cancelAtPeriodEnd === undefined ? {} : { cancelAtPeriodEnd: args.cancelAtPeriodEnd }),
    ...(tx.signedDate ? { providerEventCreatedAt: tx.signedDate } : {}),
  })
  const funded = await repository.confirmBillingAccountPaidPeriod({
    billingAccountId,
    stripeCustomerId: tx.appAccountToken.toLowerCase(),
    stripeSubscriptionId: subscriptionId,
    paidInvoiceId: `apple:${tx.transactionId}`,
    paidPeriodStart: tx.purchaseDate,
    paidPeriodEnd: tx.expiresDate,
    amountCents: plan.amountCents,
  })
  const after = funded.applied ? null : await repository.getBillingAccountSubscriptionByServer({ billingAccountId })
  return {
    active: funded.applied || (after?.stripeSubscriptionId === subscriptionId && after.status === 'active'
      && after.paidPeriodEnd !== undefined && after.paidPeriodEnd > now),
  }
}
