import { cn } from '@overlay/ui'
import { Swap } from '@overlay/ui/primitives'
import { useState, type ReactNode } from 'react'
import { WorkingOrb, type WorkingOrbKind } from './working-orb'

const CHECK = 'M4.6 9.4l3 2.9 5.8-6.3'
const CROSS = 'M5.6 5.6l6.8 6.8M12.4 5.6l-6.8 6.8'

/**
 * What a step is doing: moving dots while it runs, which gather into a check (or a cross) once it ends. A step that had
 * already ended when it first showed is only the check.
 */
export function StepMark({ running, error = false, kind = 'thinking' }: { running: boolean; error?: boolean; kind?: WorkingOrbKind }) {
  const [ran, setRan] = useState(running)
  if (running && !ran) setRan(true)
  return (
    <span className="step-mark" data-state={running ? 'running' : error ? 'error' : 'done'} aria-hidden>
      {ran ? <WorkingOrb kind={kind} small /> : null}
      <svg viewBox="0 0 18 18"><path pathLength={1} d={error ? CROSS : CHECK} /></svg>
    </span>
  )
}

/** A step's words. They roll when `id` changes and shimmer while the step runs. */
export function StepLabel({ id, running = false, title, className, children }: {
  id: string
  running?: boolean
  title?: string
  className?: string
  children: ReactNode
}) {
  return (
    <span className={cn('step-label relative block min-w-0', className)} title={title}>
      <Swap id={id} distance={7} whole>
        <span className={cn('block min-w-0 truncate', running && 'step-shimmer')}>{children}</span>
      </Swap>
    </span>
  )
}
