'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { Button, CollapsibleSection, Popover, PopoverClose, PopoverContent, PopoverTrigger, SegmentedControl, UsageMeterBar } from '@overlay/ui/primitives'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { openSettings } from '@/shared/app/settings-location'
import { StorageBar, type SidebarEntitlements } from './SidebarUsageMeters'
import type { useGaugeDisplay } from './useGaugeDisplay'
import { allowancePercent, allowanceTone, allowancePeriod, creditLabel, percentLabel, periodLabel, type GaugeMode } from './sidebarUsage'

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
  const date = periodLabel(period)
  const remaining = 100 - used
  const usedLabel = percentLabel(used)
  const leftLabel = percentLabel(used, true)
  const amount = display.mode === 'remaining' ? remaining : used
  const tone = allowanceTone(used)
  const colour = tone === 'exhausted' ? 'text-red-500' : tone === 'warning' ? 'text-amber-500' : 'text-(--foreground)'
  const label = [usedLabel + ' of allowance used', leftLabel + ' left', date].filter(Boolean).join(' · ')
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
            className="relative size-10 rounded-xl pointer-coarse:size-11">
            <svg viewBox="0 0 40 40" aria-hidden className={minimal ? 'size-6' : 'size-9'} fill="none" strokeWidth={minimal ? 4 : 2.4}>
              <circle cx="20" cy="20" r="17" stroke="var(--muted)" opacity="0.32" />
              <circle cx="20" cy="20" r="17" stroke="currentColor" pathLength="100" strokeDasharray="100"
                strokeDashoffset={100 - amount} strokeLinecap={amount === 0 ? 'butt' : 'round'} transform="rotate(-90 20 20)"
                className={colour + ' motion-safe:transition-[stroke-dashoffset] motion-safe:duration-300'} />
            </svg>
            {!minimal && <span aria-hidden className="absolute text-[11px] font-medium tracking-tight text-(--foreground) tabular-nums">{display.mode === 'remaining' ? leftLabel : usedLabel}</span>}
          </Button>
        </PopoverTrigger>
      </DelayedTooltip>
      <PopoverContent aria-label="Workspace usage" side={side} align="end" className="w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl p-1.5">
        <div className="flex items-center justify-between pl-2.5">
          <span className="text-sm font-medium">Workspace allowance</span>
          <PopoverClose asChild><Button variant="ghost" size="icon-sm" aria-label="Close usage"><X size={16} /></Button></PopoverClose>
        </div>
        <div className="space-y-2 px-2.5 pt-1.5 pb-3 text-xs text-(--muted)">
          <UsageMeterBar className="text-(--foreground) [&_span]:opacity-100" percent={used} primaryLabel={usedLabel + ' used'} secondaryLabel={leftLabel + ' left'} tone={tone} />
          {date && <p>{date}</p>}
          {period?.elapsed !== undefined && <p>{percentLabel(period.elapsed)} of the period has passed. Usage is ahead of pace.</p>}
          {credits && <p className="text-(--foreground)">{credits} remaining</p>}
          {topUp && (data.topUpBalanceCents ?? 0) > 0 && <p>Top-up balance · {topUp}</p>}
        </div>
        <CollapsibleSection label="Storage" headerClassName="min-h-10 text-xs normal-case tracking-normal text-(--muted)" className="border-t border-(--border)">
          <div className="px-3 pb-1"><StorageBar entitlements={data} /></div>
        </CollapsibleSection>
        <CollapsibleSection label="Gauge display" collapsedSummary={modes.find(option => option.value === display.mode)?.label} headerClassName="min-h-10 text-xs normal-case tracking-normal text-(--muted)" className="border-t border-(--border)">
          <SegmentedControl onChange={display.onChange} value={display.mode} options={modes} layout="stretch" ariaLabel="Gauge display" />
        </CollapsibleSection>
        <PopoverClose asChild>
          <Button variant="ghost" onClick={viewUsage} className="w-full justify-between px-2.5 text-xs">
            View detailed usage <ChevronRight size={14} />
          </Button>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  )
}
