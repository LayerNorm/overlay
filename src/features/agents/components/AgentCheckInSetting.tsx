'use client'

import { useEffect, useRef, useState } from 'react'
import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import { Select, Toggle, toast } from '@overlay/ui/primitives'
import { api } from '../../../../convex/_generated/api'
import { CHECK_IN_HOURS, MAX_CHECK_IN_PROPOSALS, formatCheckInTime } from '@/shared/agents/check-in'
import { formatWorkStartAt } from '@/shared/work/dates'

function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

function timeZoneName(timeZone: string): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'long' }).formatToParts(Date.now())
      .find((entry) => entry.type === 'timeZoneName')
    return part?.value ?? timeZone
  } catch {
    return timeZone
  }
}

/** Whether the agent checks in every day, and when. The summary is what the closed disclosure row shows. */
export function useAgentCheckIn(workspaceId: string | null, agentId: string | null) {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const state = useQuery(api.agents.checkIns.get, workspaceId && agentId && isAuthenticated && !isLoading ? { workspaceId, agentId } : 'skip')
  const ensureDefault = useMutation(api.agents.checkIns.ensureDefault)
  const asked = useRef<string | null>(null)
  // Check-ins are on by default: the first editor to open an agent that never had one turns it on at 9:00 AM their time.
  useEffect(() => {
    if (!workspaceId || !agentId || !state || state.exists || !state.canEdit || asked.current === agentId) return
    asked.current = agentId
    void ensureDefault({ workspaceId, agentId, timeZone: browserTimeZone() }).catch(() => undefined)
  }, [agentId, ensureDefault, state, workspaceId])
  const summary = !state ? undefined : state.enabled ? formatCheckInTime(state.hour, state.minute) : 'Off'
  return { state, summary }
}

export function AgentCheckInSetting({ workspaceId, agentId, agentName, state }: {
  workspaceId: string
  agentId: string
  agentName: string
  state: ReturnType<typeof useAgentCheckIn>['state']
}) {
  const set = useMutation(api.agents.checkIns.set)
  const [busy, setBusy] = useState(false)
  if (!state) return <p className="text-xs text-(--muted)">Loading…</p>

  const save = async (patch: { enabled?: boolean; hour?: number }) => {
    setBusy(true)
    try {
      await set({
        workspaceId,
        agentId,
        enabled: patch.enabled ?? state.enabled,
        hour: patch.hour ?? state.hour,
        minute: patch.hour !== undefined ? 0 : state.minute,
        ...(state.exists ? {} : { timeZone: browserTimeZone() }),
      })
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : ''
      toast.error(message.includes('automation_paid_plan_required') ? 'Daily check-ins need a paid plan.' : 'Couldn’t save the check-in.')
    } finally {
      setBusy(false)
    }
  }

  const disabled = busy || !state.canEdit
  return (
    <div className="space-y-3 text-xs" data-testid="agent-check-in">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-(--foreground)">Check in every day</p>
          <p className="mt-1 leading-5 text-(--muted)">
            {agentName} reviews its instructions, tasks and threads, then updates tasks, schedules follow-ups or proposes up to {MAX_CHECK_IN_PROPOSALS} tasks.
          </p>
        </div>
        <Toggle
          checked={state.enabled}
          disabled={disabled}
          aria-label="Check in every day"
          onCheckedChange={(enabled) => void save({ enabled })}
          className="mt-0.5 h-5 w-9 shrink-0 [&>span]:h-3.5 [&>span]:w-3.5 [&>span]:translate-x-[3px] aria-checked:[&>span]:translate-x-[18px]"
        />
      </div>
      <div className={`flex items-center justify-between gap-3 ${state.enabled ? '' : 'opacity-50'}`}>
        <span className="text-(--muted)">Time</span>
        <Select
          aria-label="Check-in time"
          disabled={disabled || !state.enabled}
          value={String(state.hour)}
          onChange={(event) => void save({ hour: Number(event.target.value) })}
          className="h-7 w-28 text-xs"
        >
          {CHECK_IN_HOURS.map((hour) => <option key={hour} value={String(hour)}>{formatCheckInTime(hour)}</option>)}
        </Select>
      </div>
      <p className="leading-5 text-(--muted)">
        {state.timeZone ? `${timeZoneName(state.timeZone)}. ` : ''}Proposals show up in Work under Proposed. Quiet days send nothing.
      </p>
      {state.exists && state.ownedByViewer && state.lastRunAt ? (
        <p className="text-(--muted-light)">Last check-in: {formatWorkStartAt(state.lastRunAt, { long: true })}</p>
      ) : null}
    </div>
  )
}
