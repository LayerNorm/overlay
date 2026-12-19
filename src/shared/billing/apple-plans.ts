import type { PaidPlanTier } from './billing-pricing'

/**
 * Plans sold on iPhone through Apple In-App Purchase. Each App Store subscription funds the same workspace plan as
 * Stripe: Personal or Teams at its minimum monthly credit. Apple's prices are set higher in App Store Connect to
 * cover its commission; the credit a workspace gets is the same everywhere.
 */
export const APPLE_PLAN_PRODUCTS = {
  'com.layernorm.overlay_mobile.personal.monthly': { tier: 'personal', amountCents: 800 },
  'com.layernorm.overlay_mobile.teams.monthly': { tier: 'teams', amountCents: 5_000 },
} as const satisfies Record<string, { tier: PaidPlanTier; amountCents: number }>

export type ApplePlanProductId = keyof typeof APPLE_PLAN_PRODUCTS

export const APPLE_PLAN_PRODUCT_IDS = Object.keys(APPLE_PLAN_PRODUCTS) as ApplePlanProductId[]

export function applePlanForProduct(productId: string | undefined) {
  return productId && productId in APPLE_PLAN_PRODUCTS ? APPLE_PLAN_PRODUCTS[productId as ApplePlanProductId] : null
}

/** Billing provider name stored on App Store subscriptions. */
export const APPLE_BILLING_PROVIDER = 'apple'

/** App Store subscriptions are stored under this prefix so their ids never collide with Stripe's. */
export function appleSubscriptionId(originalTransactionId: string) {
  return `apple:${originalTransactionId}`
}
