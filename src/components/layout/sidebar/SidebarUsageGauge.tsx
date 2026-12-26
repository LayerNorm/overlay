'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { Button, CollapsibleSection, Popover, PopoverClose, PopoverContent, PopoverTrigger, SegmentedControl, UsageMeterBar } from '@overlay/ui/primitives'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { openSettings } from '@/shared/app/settings-location'
import { StorageBar, type SidebarEntitlements } from './SidebarUsageMeters'
import type { useGaugeDisplay } from './useGaugeDisplay'
import { allowancePercent, allowanceTone, allowancePeriod, creditLabel, percentLabel, periodDate, periodLabel, type GaugeMode } from './sidebarUsage'

function GaugeValue({ label }: { label: string }) {
  return (
    <span aria-hidden className="absolute flex items-baseline text-[10px] leading-none font-medium tracking-tight text-(--foreground) tabular-nums">
      <span className={label.length > 3 ? 'text-[9px]' : undefined}>{label.slice(0, -1)}</span>
      <span className="text-[8px]">%</span>
    </span>
  )
}

const rowStyle = 'h-10 px-2 text-xs normal-case tracking-normal text-(--muted) [&>svg]:size-4'

function BalanceRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt>{label}</dt>
      <dd className="text-right text-(--foreground) tabular-nums">{value}</dd>
    </div>
  )
}

const modes = [
  { value: 'used', label: 'Used' },
  { value: 'remaining', label: 'Remaining' },
  { value: 'minimal', label: 'Minimal' },
] as const

type Display = ReturnType<typeof useGaugeDisplay>

type AccountProps = {
  children: ReactNode
  data: SidebarEntitlements | null
  workspaceId?: string | null
  display: Display
  closeMenus: () => void
  layout: 'mobile' | 'expanded' | 'rail'
}

export function UsageAccount({ children, data, workspaceId, display, closeMenus, layout }: AccountProps) {
  const used = data && allowancePercent(data)
  if (!workspaceId || !data || used === null) return children
  const rail = layout === 'rail'
  const gauge = <AllowanceGauge key={workspaceId} data={data} used={used} layout={layout} display={display} closeMenus={closeMenus} />
  return (
    <div className={rail ? 'flex flex-col items-center gap-1' : 'flex min-w-0 items-center gap-1'}>
      {rail && gauge}
      <div className={rail ? 'w-full' : 'min-w-0 flex-1'}>{children}</div>
      {!rail && gauge}
    </div>
  )
}

type GaugeProps = Pick<AccountProps, 'layout' | 'display' | 'closeMenus'> & {
  data: SidebarEntitlements
  used: number
}

function useUsageTime() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 60_000)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [])
  return now
}

function AllowanceGauge({ data, used, layout, display, closeMenus }: GaugeProps) {
  const now = useUsageTime()
  const period = allowancePeriod(data, used, now)
  const remaining = 100 - used
  const usedLabel = percentLabel(used)
  const leftLabel = percentLabel(used, true)
  const amount = display.mode === 'remaining' ? remaining : used
  const tone = allowanceTone(used)
  const colour = tone === 'exhausted' ? 'text-red-500' : tone === 'warning' ? 'text-amber-500' : 'text-(--foreground)'
  const label = [usedLabel + ' of allowance used', leftLabel + ' left', periodLabel(period)].filter(Boolean).join(' · ')
  const credits = creditLabel(data.budgetRemainingCents)
  const topUp = creditLabel(data.topUpBalanceCents)
  const minimal = display.mode === 'minimal'
  const side = layout === 'rail' ? 'right' : 'top'

  function viewUsage() {
    closeMenus()
    openSettings('/app/settings?section=workspace&workspace_tab=billing')
  }

  return (
    <Popover>
      <DelayedTooltip label={label} side={side} className="shrink-0">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={label}
            className="relative grid size-10 shrink-0 place-items-center rounded-xl">
            <svg viewBox="0 0 40 40" aria-hidden className={minimal ? 'size-6' : 'size-8'} fill="none" strokeWidth={minimal ? 4 : 2}>
              <circle cx="20" cy="20" r="16.5" stroke="var(--muted)" opacity="0.32" />
              <circle cx="20" cy="20" r="16.5" stroke="currentColor" pathLength="100" strokeDasharray="100"
                strokeDashoffset={100 - amount} strokeLinecap={amount === 0 ? 'butt' : 'round'} transform="rotate(-90 20 20)"
                className={colour + ' motion-safe:transition-[stroke-dashoffset] motion-safe:duration-300'} />
            </svg>
            {!minimal && <GaugeValue label={display.mode === 'remaining' ? leftLabel : usedLabel} />}
          </Button>
        </PopoverTrigger>
      </DelayedTooltip>
      <PopoverContent aria-label="Workspace usage" side={side} sideOffset={layout === 'rail' ? 14 : 10}
        align={layout === 'rail' ? 'end' : 'center'} alignOffset={layout === 'rail' ? -9 : 0}
        className="w-[264px] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl p-2">
        <div className="flex h-9 items-center justify-between pl-2">
          <span className="text-sm font-medium">Workspace allowance</span>
          <PopoverClose asChild><Button variant="ghost" size="icon-sm" aria-label="Close usage"><X size={16} /></Button></PopoverClose>
        </div>
        <div className="px-2 pt-1 pb-3 text-xs text-(--muted)">
          <UsageMeterBar className="gap-2 text-(--foreground) [&_span]:text-xs [&_span]:opacity-100"
            percent={used} primaryLabel={usedLabel + ' used'} secondaryLabel={leftLabel + ' left'} tone={tone} />
          <dl className="mt-3 space-y-2">
            {credits && <BalanceRow label="Remaining" value={credits} />}
            {topUp && (data.topUpBalanceCents ?? 0) > 0 && <BalanceRow label="Top-up balance" value={topUp} />}
            {period && <BalanceRow label={period.label} value={periodDate(period.end)} />}
          </dl>
          {period?.elapsed !== undefined && <p className="mt-2">Ahead of pace · {percentLabel(period.elapsed)} of cycle elapsed</p>}
        </div>
        <CollapsibleSection label="Storage" headerClassName={rowStyle} className="border-t border-(--border)">
          <div className="px-2 pb-1"><StorageBar entitlements={data} /></div>
        </CollapsibleSection>
        <CollapsibleSection label="Gauge display" collapsedSummary={modes.find(option => option.value === display.mode)?.label}
          headerClassName={rowStyle} className="border-y border-(--border)">
          <div className="px-2 pb-1">
            <SegmentedControl onChange={display.onChange} value={display.mode} options={modes} layout="stretch" ariaLabel="Gauge display" />
          </div>
        </CollapsibleSection>
        <PopoverClose asChild>
          <Button variant="ghost" onClick={viewUsage} className="h-10 w-full justify-between px-2 text-xs">
            View detailed usage <ChevronRight size={16} />
          </Button>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  )
}
