import { unstyledButton } from '@overlay/ui/control-reset'
import { Button } from '@overlay/ui/primitives'
import { Trace, TraceIcon, TraceLine } from '@overlay/ui/ai'
import { ChevronRight } from 'lucide-react'
import { workedForLabel } from '@overlay/chat-core'

import { StepLabel } from './step-line'
import { DiffStats } from './tool-call-description-line'

export { formatWorkDuration } from '@overlay/chat-core'

/**
 * The row a settled assistant turn shows at the top when it did any work.
 * It is a mode toggle, not a container: expanding switches the whole message
 * to the raw timeline with every work segment back at its true position.
 */
export function WorkedForGroup({
  durationMs,
  toolCallCount = 0,
  expanded,
  onToggle,
  diff,
  enter = false,
}: {
  /** Measured turn time; absent on reloaded messages, which read "Worked". */
  durationMs?: number | null
  toolCallCount?: number
  expanded: boolean
  onToggle: () => void
  /** Lines the turn's file edits added and removed, when any edit reported counts. */
  diff?: { added: number; removed: number } | null
  /** The work folded just now, on screen. */
  enter?: boolean
}) {
  const label = workedForLabel(durationMs, toolCallCount)

  return (
    <Trace className={enter ? 'step-enter' : undefined}>
      <Button
        variant="ghost"
        onClick={onToggle}
        aria-expanded={expanded}
        className={unstyledButton('h-auto w-fit max-w-full rounded-lg p-0 min-h-7 text-[13px] leading-snug hover:bg-transparent')}
      >
        <TraceLine>
          <StepLabel id={label}>{label}</StepLabel>
          {diff ? <DiffStats added={diff.added} removed={diff.removed} /> : null}
          <TraceIcon className={`transition-transform duration-200 ${expanded ? 'rotate-90' : ''}`}>
            <ChevronRight />
          </TraceIcon>
        </TraceLine>
      </Button>
    </Trace>
  )
}
