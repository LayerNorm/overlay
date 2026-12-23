export type OverlayPlanKind = 'free' | 'paid'

export type LegacyOverlayTier = 'free' | 'pro' | 'max'

export const PAID_PLAN_MIN_AMOUNT_CENTS = 800
export const PAID_PLAN_MAX_AMOUNT_CENTS = 50_000
export const PAID_PLAN_STEP_AMOUNT_CENTS = 100
export const PAID_PLAN_UNIT_AMOUNT_CENTS = 100

/** Paid plans: Personal is one person with only the personal scope; Teams adds members and the workspace scope. */
export type PaidPlanTier = 'personal' | 'teams'
export const PAID_PLAN_TIERS: readonly PaidPlanTier[] = ['personal', 'teams']
export const PLAN_TIER_MIN_AMOUNT_CENTS: Record<PaidPlanTier, number> = { personal: 800, teams: 5_000 }
/** Stripe subscription metadata key that names the tier. */
export const PLAN_TIER_METADATA_KEY = 'overlayPlanTier'

/** What a workspace can do: `free` without a paid plan, `unlimited` where billing is off (self-hosted, Enterprise). */
export type WorkspacePlanTier = 'free' | PaidPlanTier | 'unlimited'

export function parsePaidPlanTier(value: unknown): PaidPlanTier | undefined {
  return value === 'personal' || value === 'teams' ? value : undefined
}

/** A plan without a tier (started before tiers) is Personal; Teams below its minimum counts as Personal. */
export function effectivePaidPlanTier(planTier: string | null | undefined, planAmountCents: number): PaidPlanTier {
  return planTier === 'teams' && planAmountCents >= PLAN_TIER_MIN_AMOUNT_CENTS.teams ? 'teams' : 'personal'
}

/** Only Teams (and billing-off deployments) have members and the workspace scope. */
export function tierHasWorkspaceScope(tier: WorkspacePlanTier): boolean {
  return tier === 'teams' || tier === 'unlimited'
}

export function isValidPlanAmountForTier(amountCents: number, tier: PaidPlanTier): boolean {
  return clampPaidPlanAmountCents(amountCents) === amountCents && amountCents >= PLAN_TIER_MIN_AMOUNT_CENTS[tier]
}

/** Free is Overlay Desktop with the person's own models, plus these cloud limits. */
export const FREE_PLAN_STORAGE_BYTES = 1024 * 1024 * 1024
export const FREE_PLAN_MEMORY_LIMIT = 500
export const FREE_PLAN_SYNCED_THREAD_LIMIT = 100
/** Per person per calendar month (UTC), in threads on their own computer. */
export const FREE_PLAN_WEB_SEARCHES_PER_MONTH = 50
export const FREE_PLAN_LIMIT_LABELS = { storage: '1 GB', memories: '500', syncedThreads: '100', webSearches: '50' } as const
export const PAID_STORAGE_BASE_PLAN_AMOUNT_CENTS = 800
/** Paid storage: this much for every $8 of plan. */
export const PAID_STORAGE_BASE_BYTES = 10 * 1024 * 1024 * 1024

export const TOP_UP_MIN_AMOUNT_CENTS = 800
export const TOP_UP_MAX_AMOUNT_CENTS = 50_000
export const TOP_UP_STEP_AMOUNT_CENTS = 100
export const TOP_UP_UNIT_AMOUNT_CENTS = 100

export function clampPaidPlanAmountCents(amountCents: number): number {
  if (!Number.isFinite(amountCents)) return PAID_PLAN_MIN_AMOUNT_CENTS
  const rounded = Math.round(amountCents / PAID_PLAN_STEP_AMOUNT_CENTS) * PAID_PLAN_STEP_AMOUNT_CENTS
  return Math.max(PAID_PLAN_MIN_AMOUNT_CENTS, Math.min(PAID_PLAN_MAX_AMOUNT_CENTS, rounded))
}

export function clampTopUpAmountCents(amountCents: number): number {
  if (!Number.isFinite(amountCents)) return TOP_UP_MIN_AMOUNT_CENTS
  const rounded = Math.round(amountCents / TOP_UP_STEP_AMOUNT_CENTS) * TOP_UP_STEP_AMOUNT_CENTS
  return Math.max(TOP_UP_MIN_AMOUNT_CENTS, Math.min(TOP_UP_MAX_AMOUNT_CENTS, rounded))
}

export function isPaidPlanKind(planKind: string | null | undefined): planKind is 'paid' {
  return planKind === 'paid'
}

export function derivePlanKind(params: {
  planKind?: string | null
  tier?: string | null
}): OverlayPlanKind {
  if (params.planKind === 'free' || params.planKind === 'paid') {
    return params.planKind
  }
  return params.tier === 'free' || !params.tier ? 'free' : 'paid'
}

export function legacyTierPlanAmountCents(tier: LegacyOverlayTier | string | null | undefined): number {
  if (tier === 'max') return 10_000
  if (tier === 'pro') return 2_000
  return 0
}

export function derivePlanAmountCents(params: {
  planKind?: string | null
  tier?: string | null
  planAmountCents?: number | null
}): number {
  const planKind = derivePlanKind(params)
  if (planKind === 'free') return 0
  if (typeof params.planAmountCents === 'number' && Number.isFinite(params.planAmountCents) && params.planAmountCents > 0) {
    return clampPaidPlanAmountCents(params.planAmountCents)
  }
  return clampPaidPlanAmountCents(legacyTierPlanAmountCents(params.tier))
}

/** Validate a supplied rate; billing never silently substitutes a pricing policy. */
export function getMarkupBasisPoints(markupBasisPoints: number): number {
  if (!Number.isSafeInteger(markupBasisPoints) || markupBasisPoints < 0) {
    throw new Error('Usage markup must be a non-negative integer in basis points')
  }
  return markupBasisPoints
}

/** Pure parser: environment reads belong to the Next or Convex server boundary. */
export function parseUsageMarkupBasisPoints(value: string | undefined): number {
  if (!value || !/^\d+$/.test(value.trim())) {
    throw new Error('OVERLAY_USAGE_MARKUP_BPS must be configured as a non-negative integer')
  }
  return getMarkupBasisPoints(Number(value.trim()))
}

export function quantityToPlanAmountCents(quantity?: number | null): number {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
    return 0
  }
  return clampPaidPlanAmountCents(Math.round(quantity) * PAID_PLAN_UNIT_AMOUNT_CENTS)
}

export function planAmountCentsToQuantity(planAmountCents: number): number {
  return Math.max(1, Math.round(clampPaidPlanAmountCents(planAmountCents) / PAID_PLAN_UNIT_AMOUNT_CENTS))
}

export function topUpAmountCentsToQuantity(amountCents: number): number {
  return Math.max(1, Math.round(clampTopUpAmountCents(amountCents) / TOP_UP_UNIT_AMOUNT_CENTS))
}

export function quantityToTopUpAmountCents(quantity?: number | null): number {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
    return 0
  }
  return clampTopUpAmountCents(Math.round(quantity) * TOP_UP_UNIT_AMOUNT_CENTS)
}

export function isValidTopUpAmount(amountCents: number): boolean {
  if (!Number.isFinite(amountCents)) return false
  const rounded = Math.round(amountCents)
  return (
    rounded >= TOP_UP_MIN_AMOUNT_CENTS &&
    rounded <= TOP_UP_MAX_AMOUNT_CENTS &&
    rounded % TOP_UP_STEP_AMOUNT_CENTS === 0
  )
}

export function getStorageLimitBytes(params: {
  planKind: OverlayPlanKind
  planAmountCents: number
}): number {
  if (params.planKind === 'free') return FREE_PLAN_STORAGE_BYTES
  const ratio = clampPaidPlanAmountCents(params.planAmountCents) / PAID_STORAGE_BASE_PLAN_AMOUNT_CENTS
  return Math.max(PAID_STORAGE_BASE_BYTES, Math.round(PAID_STORAGE_BASE_BYTES * ratio))
}

export function roundCurrencyCents(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100) / 100
}

export function dollarsToCents(value: number): number {
  return roundCurrencyCents(value * 100)
}

export function applyMarkupToCents(params: {
  providerCostCents: number
  markupBasisPoints: number
}): number {
  const markupBasisPoints = getMarkupBasisPoints(params.markupBasisPoints)
  const multiplier = 1 + markupBasisPoints / 10_000
  return roundCurrencyCents(Math.max(0, params.providerCostCents) * multiplier)
}

export function applyMarkupToDollars(params: {
  providerCostUsd: number
  markupBasisPoints: number
}): number {
  return applyMarkupToCents({
    providerCostCents: dollarsToCents(params.providerCostUsd),
    markupBasisPoints: params.markupBasisPoints,
  })
}

export function centsToDollarAmount(cents: number): number {
  if (!Number.isFinite(cents)) return 0
  return Math.round(cents) / 100
}

export function formatDollarAmount(cents: number): string {
  return `$${centsToDollarAmount(cents).toFixed(2)}`
}
