'use client'

import { useEffect, useRef, useState } from 'react'
import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import { Select, toast } from '@overlay/ui/primitives'
import { api } from '../../../../convex/_generated/api'
import { CHECK_IN_HOURS, MAX_CHECK_IN_PROPOSALS, formatCheckInTime } from '@/shared/agents/check-in'
import { formatWorkStartAt } from '@/shared/work/dates'
import { SettingsGroup, SettingsRow, SettingsSwitch } from '@/components/layout/SettingsList'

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

/** Whether the agent checks in every day, and when. The summary is what its settings row shows. */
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
  if (!state) return <p role="status" className="px-4 text-[13px] text-(--muted)">Loading…</p>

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
    <div className="flex flex-col gap-[22px]" data-testid="agent-check-in">
      <SettingsGroup note={`${agentName} reviews its instructions, tasks and threads, then updates tasks, schedules follow-ups or proposes up to ${MAX_CHECK_IN_PROPOSALS} tasks.`}>
        <SettingsSwitch label="Check in every day" name="Check in every day" checked={state.enabled} disabled={disabled}
          onCheckedChange={(enabled) => void save({ enabled })} />
        {state.enabled ? (
          <SettingsRow label="Time" trailing={(
            <Select aria-label="Check-in time" disabled={disabled} value={String(state.hour)}
              onChange={(event) => void save({ hour: Number(event.target.value) })} className="h-8 w-28 border-0 bg-transparent text-sm text-(--muted)">
              {CHECK_IN_HOURS.map((hour) => <option key={hour} value={String(hour)}>{formatCheckInTime(hour)}</option>)}
            </Select>
          )} />
        ) : null}
        {state.exists && state.ownedByViewer && state.lastRunAt
          ? <SettingsRow label="Last check-in" value={formatWorkStartAt(state.lastRunAt, { long: true })} /> : null}
      </SettingsGroup>
      <p className="-mt-3 px-4 text-xs leading-[1.45] text-(--muted)">
        {state.timeZone ? `${timeZoneName(state.timeZone)}. ` : ''}Proposals show up in Work under Proposed. Quiet days send nothing.
      </p>
    </div>
  )
}
