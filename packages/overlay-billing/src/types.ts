export interface Entitlements {
  status?: 'active' | 'canceled' | 'past_due' | 'trialing'
  paidPeriodStart?: number
  paidPeriodEnd?: number
  tier: 'free' | 'pro' | 'max'
  planKind?: 'free' | 'paid'
  planAmountCents?: number
  creditsUsed: number
  creditsTotal: number
  budgetUsedCents?: number
  budgetTotalCents?: number
  budgetRemainingCents?: number
  allowanceTotalCents?: number
  allowanceUsedCents?: number
  allowancePercentUsed?: number
  topUpBalanceCents?: number
  autoTopUpEnabled?: boolean
  topUpAmountCents?: number
  autoTopUpAmountCents?: number
  autoTopUpConsentGranted?: boolean
  topUpMinAmountCents?: number
  topUpMaxAmountCents?: number
  topUpStepAmountCents?: number
  dailyUsage: { ask: number; write: number; agent: number }
  dailyLimits?: { ask: number; write: number; agent: number }
  overlayStorageBytesUsed?: number
  overlayStorageBytesLimit?: number
  transcriptionSecondsUsed?: number
  transcriptionSecondsLimit?: number
  localTranscriptionEnabled?: boolean
  resetAt?: string
  billingPeriodEnd?: string
  lastSyncedAt?: number
}

export interface CheckoutArgs {
  userId: string
  billingAccountId?: string
  workspaceId?: string
  email?: string
  kind?: 'paid_plan' | 'budget_topup'
  planAmountCents?: number
  /** Start with this many free days; the card is saved now and charged when they end. */
  trialDays?: number
  topUpAmountCents?: number
  autoTopUpEnabled?: boolean
  successUrl?: string
  cancelUrl?: string
  returnUrl?: string
  metadata?: Record<string, string | number | boolean | null | undefined>
}

export interface ChangePlanArgs {
  subscriptionId: string
  billingAccountId: string
  planTier: 'personal' | 'teams'
  planAmountCents: number
}

export interface ChangePlanResult {
  planAmountCents: number
  quantity: number
  status?: string
}

export interface CheckoutResult {
  url: string
  providerSessionId?: string
}

export interface PortalResult {
  url: string
  providerSessionId?: string
}

export interface PortalSessionArgs {
  userId: string
  billingAccountId?: string
  workspaceId?: string
  sessionId?: string
  email?: string
  returnUrl?: string
}

export interface CheckoutSessionVerificationArgs {
  sessionId: string
  userId: string
  billingAccountId?: string
  workspaceId?: string
  kind: 'paid_plan' | 'budget_topup'
  allowLatestCompletedFallback?: boolean
}

export interface CheckoutSessionVerificationResult {
  /** This checkout started a free trial, so there is no payment yet to verify. */
  trial?: boolean
  paidInvoiceId?: string
  paidPeriodStart?: number
  paidPeriodEnd?: number
  providerSessionId: string
  providerCustomerId?: string
  providerSubscriptionId?: string
  providerPriceId?: string
  providerQuantity?: number
  status?: string
  mode?: string
  paymentStatus?: string
  planAmountCents?: number
  topUpAmountCents?: number
  autoTopUpEnabled?: boolean
  offSessionConsentAt?: number
  currentPeriodStart?: number
  currentPeriodEnd?: number
  amountTotalCents?: number
  currency?: string
  paymentIntentId?: string
  metadata?: Record<string, string>
}

export type UsageKind =
  | 'ask'
  | 'write'
  | 'agent'
  | 'embedding'
  | 'transcription'
  | 'generation'
  | 'sandbox'

export interface UsageArgs {
  userId: string
  accessToken?: string
  type: UsageKind
  modelId?: string
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  cost: number
  timestamp?: number
}

export interface BillingProvider {
  getEntitlements(userId: string): Promise<Entitlements>
  createCheckoutSession(args: CheckoutArgs): Promise<CheckoutResult>
  createPortalSession(userId: string): Promise<PortalResult>
  createCustomerPortalSession?(args: PortalSessionArgs): Promise<PortalResult>
  verifyCheckoutSession?(args: CheckoutSessionVerificationArgs): Promise<CheckoutSessionVerificationResult>
  recordUsage(args: UsageArgs): Promise<void>
  cancelSubscription?(subscriptionId: string): Promise<void>
  /**
   * Ends a free trial now and charges the saved card, unless the trial has been canceled or is already over. Throws,
   * with the trial unchanged, when the charge fails.
   */
  endTrialNow?(args: { subscriptionId: string; billingAccountId: string }): Promise<'charged' | 'canceled' | 'over'>
  /** Moves a live plan to another tier and amount, prorated. */
  changePlan?(args: ChangePlanArgs): Promise<ChangePlanResult>
}
