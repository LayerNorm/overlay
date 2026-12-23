'use client'

import { useState } from 'react'
import { unstyledButton } from '@overlay/ui/control-reset'
import { Button } from '@overlay/ui/primitives'
import { TraceIcon } from '@overlay/ui/ai'
import { ChevronRight } from 'lucide-react'
import { Fold } from './fold'
import { StepLabel } from './step-line'

export type RunPlanStep = {
  id: string
  title: string
  status: string
}

export type RunPlanPhase = 'active' | 'waiting' | 'ended'

function isSettled(step: RunPlanStep): boolean {
  return step.status === 'done' || step.status === 'skipped'
}

type StepView = { state: 'done' | 'now' | 'waiting' | 'off' | 'todo'; note?: string }

function stepView(step: RunPlanStep, current: boolean, phase: RunPlanPhase): StepView {
  if (step.status === 'done') return { state: 'done' }
  if (step.status === 'skipped') return { state: 'off', note: 'skipped' }
  if (current && phase === 'waiting') return { state: 'waiting', note: 'waiting for your answer' }
  if (current && phase === 'ended') return { state: 'off', note: 'stopped' }
  return { state: current ? 'now' : 'todo' }
}

/** A ring that turns while its step runs, then fills and draws its check. */
function PlanMark() {
  return (
    <svg className="plan-mark" viewBox="0 0 20 20" aria-hidden>
      <circle className="plan-ring" cx="10" cy="10" r="7.6" />
      <circle className="plan-arc" cx="10" cy="10" r="7.6" />
      <circle className="plan-disc" cx="10" cy="10" r="8.4" />
      <path className="plan-check" pathLength={1} d="M6.4 10.4l2.5 2.4 4.7-5.1" />
      <path className="plan-dash" d="M7 10h6" />
    </svg>
  )
}

function currentStepId(steps: readonly RunPlanStep[]): string | undefined {
  return (steps.find(step => step.status === 'running') ?? steps.find(step => !isSettled(step)))?.id
}

/** Once a response has ended with every step settled, the plan moves into the "Worked for" dropdown. */
export function isRunPlanSettled(steps: readonly RunPlanStep[], phase: RunPlanPhase): boolean {
  return phase === 'ended' && steps.length > 0 && steps.every(isSettled)
}

/**
 * Only the plan of a response that is still running (or waiting for an answer) is open. Once a response ends, its plan
 * folds to its header, so a thread with several responses shows one open plan and earlier ones open on click.
 */
export function RunPlan({ steps, phase }: { steps: readonly RunPlanStep[]; phase: RunPlanPhase }) {
  const [expanded, setExpanded] = useState(false)
  const current = currentStepId(steps)
  const collapsible = phase === 'ended'
  const open = !collapsible || expanded
  const count = `${steps.filter(isSettled).length} of ${steps.length} done`
  const header = (
    <span className="flex min-h-7 items-center gap-[7px] text-[13px] leading-5 text-(--muted)">
      <span className="font-medium text-(--foreground)">Plan</span>
      <StepLabel id={count} className="tabular-nums">{count}</StepLabel>
      {collapsible ? (
        <TraceIcon className={`-ml-1 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`}>
          <ChevronRight />
        </TraceIcon>
      ) : null}
    </span>
  )
  return (
    <div className="min-w-0 py-1">
      {collapsible ? (
        <Button
          variant="ghost"
          onClick={() => setExpanded(value => !value)}
          aria-expanded={expanded}
          className={unstyledButton('h-auto w-fit max-w-full rounded-lg p-0 font-normal hover:bg-transparent')}
        >
          {header}
        </Button>
      ) : header}
      <Fold open={open}>
        <ol className="plan-steps" aria-label="Plan steps">
          {steps.map((step) => {
            const { state, note } = stepView(step, step.id === current, phase)
            return (
              <li key={step.id} className="plan-step" data-state={state}>
                <PlanMark />
                {step.title}
                {note ? <span className="text-(--muted)"> · {note}</span> : null}
              </li>
            )
          })}
        </ol>
      </Fold>
    </div>
  )
}
