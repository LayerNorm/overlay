import { centsToBillingCredits } from '@/shared/billing/billing-account'
import type { SidebarEntitlements } from './SidebarUsageMeters'

export type GaugeMode = 'used' | 'remaining' | 'minimal'

export function allowancePercent(data: SidebarEntitlements): number | null {
  const total = data.allowanceTotalCents ?? data.budgetTotalCents ?? data.creditsTotal * 100
  if (!Number.isFinite(total) || total <= 0) return null
  const spent = data.allowanceUsedCents ?? data.budgetUsedCents ?? data.creditsUsed
  const percent = data.allowancePercentUsed ?? spent / total * 100
  return Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null
}

export function allowanceTone(used: number) {
  return used >= 100 ? 'exhausted' : used >= 80 ? 'warning' : 'default'
}

export function percentLabel(used: number, remaining = false) {
  const percent = remaining ? 100 - used : used
  if (percent > 0 && percent < 1) return '<1%'
  if (percent > 99 && percent < 100) return '>99%'
  return (remaining ? 100 - Math.round(used) : Math.round(used)) + '%'
}

export function creditLabel(cents?: number) {
  if (cents === undefined || !Number.isFinite(cents) || cents < 0) return null
  const credits = centsToBillingCredits(cents)
  if (credits === 0 && cents > 0) return '<1 credit'
  return credits.toLocaleString() + (credits === 1 ? ' credit' : ' credits')
}

const DAY = 86_400_000

function upcoming(timestamp: number | undefined, now: number): timestamp is number {
  return timestamp !== undefined && timestamp > now && Number.isFinite(new Date(timestamp).getTime())
}

export function allowancePeriod(data: SidebarEntitlements, used: number, now: number) {
  if (data.planKind !== 'paid') return null
  if (data.status === 'trialing') {
    return upcoming(data.trialEndsAt, now) ? { label: 'Trial ends', end: data.trialEndsAt } : null
  }
  if (data.status !== 'active') return null
  const start = data.paidPeriodStart
  const end = data.paidPeriodEnd
  const billingEnd = Date.parse(data.billingPeriodEnd ?? '')
  if (!upcoming(end, now)) return null
  const aligned = billingEnd === end
  const label = aligned && data.cancelAtPeriodEnd === false ? 'Resets' : 'Period ends'
  if (start === undefined || !Number.isFinite(start) || start <= 0 || start > now || !aligned) {
    return { label: 'Period ends', end }
  }
  const elapsed = (now - start) / (end - start) * 100
  const ahead = now - start >= DAY && used < 100 && used - elapsed >= 10
  return { label, end, elapsed: ahead ? elapsed : undefined }
}

export function periodDate(end: number) {
  return new Date(end).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function periodLabel(period: ReturnType<typeof allowancePeriod>) {
  return period ? period.label + ' ' + periodDate(period.end) : null
}
