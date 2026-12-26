'use client'

import { AlertCircle } from 'lucide-react'
import { UsageMeterBar } from '@overlay/ui/primitives'
import { allowancePercent, allowanceTone } from './sidebarUsage'
import { formatBytes } from '@/shared/storage/storage-limits'

export interface SidebarEntitlements {
  tier: 'free' | 'pro' | 'max'
  planKind?: 'free' | 'paid'
  status?: string
  paidPeriodStart?: number
  paidPeriodEnd?: number
  billingPeriodEnd?: string
  cancelAtPeriodEnd?: boolean
  trialEndsAt?: number
  creditsUsed: number
  creditsTotal: number
  budgetUsedCents?: number
  budgetTotalCents?: number
  budgetRemainingCents?: number
  allowanceTotalCents?: number
  allowanceUsedCents?: number
  allowancePercentUsed?: number
  topUpBalanceCents?: number
  dailyUsage: { ask: number; write: number; agent: number }
  overlayStorageBytesUsed: number
  overlayStorageBytesLimit: number
}

function planKindOf(entitlements: SidebarEntitlements): 'free' | 'paid' {
  return entitlements.planKind ?? (entitlements.tier === 'free' ? 'free' : 'paid')
}

function AllowanceMeter({ entitlements }: { entitlements: SidebarEntitlements }) {
  const usedPctRaw = allowancePercent(entitlements)
  if (usedPctRaw === null) return <p className="text-[11px] text-(--muted)">No allowance limit set</p>
  const tone = allowanceTone(usedPctRaw)

  return (
    <UsageMeterBar
      percent={usedPctRaw}
      tone={tone}
      primaryLabel={
        <>{usedPctRaw.toFixed(1)}% allowance used</>
      }
      trailingIcon={tone === 'exhausted' ? <AlertCircle size={11} /> : undefined}
    />
  )
}

export function UsageBar({ entitlements }: { entitlements: SidebarEntitlements | null }) {
  if (!entitlements) {
    return <p className="text-[11px] text-(--muted-light)">Loading...</p>
  }

  if (planKindOf(entitlements) === 'free') {
    return <p className="text-[11px] text-(--muted-light)">Auto model messages are unlimited. Premium models and budgeted tools are unavailable on this plan.</p>
  }

  return <AllowanceMeter entitlements={entitlements} />
}

export function StorageBar({ entitlements }: { entitlements: SidebarEntitlements | null }) {
  if (!entitlements) {
    return <p className="text-[11px] text-(--muted-light)">Loading...</p>
  }

  const usedBytes = Math.max(0, entitlements.overlayStorageBytesUsed)
  const limitBytes = Math.max(0, entitlements.overlayStorageBytesLimit)
  const remainingBytes = Math.max(0, limitBytes - usedBytes)
  const usedPct = limitBytes > 0 ? Math.min(100, (usedBytes / limitBytes) * 100) : 0
  const warning = usedPct >= 80
  const exhausted = limitBytes > 0 && remainingBytes <= 0
  const tone = exhausted ? 'exhausted' : warning ? 'warning' : 'default'

  return (
    <UsageMeterBar
      percent={usedPct}
      tone={tone}
      primaryLabel={`${formatBytes(remainingBytes)} available`}
      secondaryLabel={`${formatBytes(usedBytes)} / ${formatBytes(limitBytes)}`}
    />
  )
}
