'use client'

import { useRef, useState } from 'react'
import { Check, CircleAlert, CircleDot, LoaderCircle } from 'lucide-react'
import type { AutomationRunSummary } from '@overlay/app-core'
import { formatAutomationRunError } from '@overlay/app-core/automations'
import { Button, Input } from '@overlay/ui/primitives'
import { SettingsRow } from '@/components/layout/SettingsList'
import { formatRunTime } from '@/shared/automations/schedule-draft'

/** The name in the panel's hero, edited in place like an agent's name. */
export function InlineName({ value, onCommit }: { value: string; onCommit: (next: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const editing = useRef(false)
  const finish = (commit: boolean) => {
    if (!editing.current) return
    editing.current = false
    const next = draft?.trim()
    if (commit && next && next !== value) onCommit(next)
    setDraft(null)
  }
  if (draft === null) {
    return (
      <Button
        variant="ghost"
        type="button"
        aria-label="Edit automation name"
        onClick={() => { editing.current = true; setDraft(value) }}
        className="h-auto max-w-full rounded-lg px-2 py-0.5 text-[22px] font-semibold leading-7 tracking-[-0.01em] text-(--foreground) hover:bg-(--surface-subtle)"
      >
        <span className="line-clamp-2">{value}</span>
      </Button>
    )
  }
  return (
    <Input
      autoFocus
      aria-label="Automation name"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); finish(false) }
        else if (event.key === 'Enter') { event.preventDefault(); finish(true) }
      }}
      className="h-9 text-center text-[22px] font-semibold"
    />
  )
}

type RunTone = 'completed' | 'failed' | 'running' | 'other'

function runTone(status: AutomationRunSummary['status']): RunTone {
  if (status === 'completed' || status === 'succeeded') return 'completed'
  if (status === 'failed' || status === 'dead_letter') return 'failed'
  if (status === 'queued' || status === 'running' || status === 'cancel_requested') return 'running'
  return 'other'
}

const RUN_LABELS: Record<Exclude<RunTone, 'failed'>, string> = { completed: 'Completed', running: 'Running', other: 'Skipped' }

/** Later than this, a run on a computer waited for it to be awake. */
const LATE_MS = 5 * 60_000

export function RunRow({ run, onRetry }: { run: AutomationRunSummary; onRetry: () => void }) {
  const tone = runTone(run.status)
  const spinning = tone === 'running' && !run.waitingForOwner
  const Icon = tone === 'failed' ? CircleAlert : run.waitingForOwner ? CircleDot : spinning ? LoaderCircle : Check
  const scheduled = !run.triggerSource
  const late = scheduled && run.localEnvironmentId && run.startedAt && run.startedAt - run.scheduledFor > LATE_MS
  const label = run.localEnvironmentId && run.status === 'queued' ? 'Waiting for your computer' : run.stage === 'asked_owner' ? 'Asked you something' : run.waitingForOwner ? 'Waiting for you' : run.status === 'cancelled' ? 'Cancelled' : tone === 'failed' ? null : RUN_LABELS[tone]
  const error = tone === 'failed' ? formatAutomationRunError(run.errorMessage ?? run.error) : null
  return (
    <SettingsRow
      title={error ?? undefined}
      leading={(
        <span className="agent-thread-status" data-status={tone === 'failed' ? 'failed' : undefined}>
          <Icon size={15} aria-hidden className={spinning ? 'animate-spin motion-reduce:animate-none' : undefined} />
        </span>
      )}
      hint={late ? 'Ran late, your computer was asleep' : undefined}
      label={formatRunTime(run.startedAt ?? run.scheduledFor ?? run.createdAt)}
      value={label ?? undefined}
      trailing={label === null ? <Button type="button" variant="ghost" size="sm" onClick={onRetry} className="rounded-full text-(--muted)">Retry</Button> : undefined}
    />
  )
}
