'use client'

import { SegmentedControl } from '@overlay/ui/primitives'
import { PAID_PLAN_MAX_AMOUNT_CENTS, PLAN_TIER_MIN_AMOUNT_CENTS, type PaidPlanTier } from '@/shared/billing/billing-pricing'
import { DollarAmountInput } from './DollarAmountInput'

export const PLAN_TIER_COPY: Record<PaidPlanTier, { name: string; description: string }> = {
  personal: { name: 'Personal', description: 'For one person. Hosted models and Overlay Cloud computers from monthly credit, and 10 GB of storage for every $8.' },
  teams: { name: 'Teams', description: 'For people and agents working together. Invite your team, with a shared workspace and shared monthly credit. No seat fee.' },
}

const OPTIONS = [
  { value: 'personal' as const, label: 'Personal' },
  { value: 'teams' as const, label: 'Teams' },
]

/** Personal or Teams and a monthly amount at or above the tier's minimum. Switching tier raises the amount if needed. */
export function WorkspacePlanPicker({
  tier,
  amountCents,
  onChange,
  disabled = false,
}: {
  tier: PaidPlanTier
  amountCents: number
  onChange: (next: { tier: PaidPlanTier; amountCents: number }) => void
  disabled?: boolean
}) {
  const min = PLAN_TIER_MIN_AMOUNT_CENTS[tier]
  return (
    <div className="space-y-3">
      <SegmentedControl
        ariaLabel="Plan"
        value={tier}
        options={OPTIONS}
        disabled={disabled}
        layout="stretch"
        onChange={(next) => onChange({ tier: next, amountCents: Math.max(amountCents, PLAN_TIER_MIN_AMOUNT_CENTS[next]) })}
      />
      <p className="text-xs leading-5 text-(--muted)">{PLAN_TIER_COPY[tier].description}</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-(--muted)">From ${min / 100} a month</span>
        <DollarAmountInput
          key={tier}
          label="Monthly amount"
          valueCents={Math.max(amountCents, min)}
          minCents={min}
          maxCents={PAID_PLAN_MAX_AMOUNT_CENTS}
          suffix="/month"
          onChange={(cents) => onChange({ tier, amountCents: cents })}
        />
      </div>
    </div>
  )
}
