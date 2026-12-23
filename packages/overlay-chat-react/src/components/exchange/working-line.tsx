'use client'

import { useEffect, useState } from 'react'
import type { AssistantVisualBlock } from '@overlay/chat-core'
import { TraceLine } from '@overlay/ui/ai'
import { StepLabel, StepMark } from './step-line'
import { currentWorkingStep } from './working-orb'

/** A step says how long it is taking only once that is worth knowing. */
const SECONDS_FROM = 5
/** Text that has not grown for this long has paused, so the line says what is happening again. */
const TEXT_PAUSE_MS = 1500

/** Whole seconds this step has been running. Keyed by the step, so a new step starts again from zero. */
function StepSeconds() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  return seconds >= SECONDS_FROM ? <span aria-hidden className="step-seconds">{seconds}s</span> : null
}

function useTextArriving(length: number): boolean {
  const [arriving, setArriving] = useState(false)
  useEffect(() => {
    if (!length) return
    const start = setTimeout(() => setArriving(true), 0)
    const stop = setTimeout(() => setArriving(false), TEXT_PAUSE_MS)
    return () => { clearTimeout(start); clearTimeout(stop) }
  }, [length])
  return arriving && length > 0
}

/**
 * The line at the bottom of a live reply between tool calls: "Thinking" or "Writing the reply". It is as tall as a step, so
 * the step that starts next takes its place, and it steps back while words arrive, which show the progress themselves.
 */
export function WorkingLine({ blocks, writing = false, enter = false }: {
  blocks: readonly AssistantVisualBlock[]
  /** Words are being revealed. */
  writing?: boolean
  /** The step above just ended on screen, so this opens below it. Read when it mounts. */
  enter?: boolean
}) {
  const step = currentWorkingStep(blocks)
  const last = blocks.at(-1)
  const arriving = useTextArriving(last?.kind === 'text' ? last.text.length : 0)
  const [entering] = useState(enter)
  return (
    <div className={entering ? 'working-line working-line-enter' : 'working-line'} data-quiet={arriving || writing || undefined}
      data-after-step={last && last.kind !== 'text' ? '' : undefined} aria-busy="true" data-loading-presentation="standalone" data-working-line>
      <TraceLine status="running" className="step-line" role="status" aria-live="polite">
        <StepMark running kind={step.orb} />
        <StepLabel id={step.lead} running>{step.lead}{step.rest ? `: ${step.rest}` : null}</StepLabel>
      </TraceLine>
      <StepSeconds key={step.lead} />
    </div>
  )
}
