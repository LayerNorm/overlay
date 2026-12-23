import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
} from '@overlay/ui/ai'
import type { ReactNode } from 'react'

import { StepLabel, StepMark } from './step-line'
import type { WorkingOrbKind } from './working-orb'

/** One work step: a title, plus details behind a collapsible trigger when there are any. */
export function TraceStep({
  label,
  running,
  error = false,
  kind = 'thinking',
  open = false,
  onOpenChange,
  expandLabel,
  children,
}: {
  label: ReactNode
  running: boolean
  error?: boolean
  kind?: WorkingOrbKind
  open?: boolean
  onOpenChange?: (open: boolean) => void
  expandLabel?: string
  children?: ReactNode
}) {
  const line = (
    <TraceLine status={running ? 'running' : error ? 'error' : undefined} className="step-line">
      <StepMark running={running} error={error} kind={kind} />
      <StepLabel id={running ? 'running' : 'done'} running={running}>{label}</StepLabel>
    </TraceLine>
  )
  if (!children) return line
  return (
    <Trace>
      <TraceCollapsible open={open} onOpenChange={onOpenChange ?? (() => {})}>
        <TraceCollapsibleTrigger aria-label={expandLabel}>
          {line}
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>{children}</TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
