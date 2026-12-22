'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bot, CalendarClock, Check, CirclePlay, Globe, Power, Sparkles, Trash2 } from 'lucide-react'
import type { AutomationDetail, AutomationRunSummary } from '@overlay/app-core'
import { getAutomationDisplayName, supportedTimeZoneOptions } from '@overlay/app-core/automations'
import type { ChatModel } from '@overlay/chat-core'
import { ChatModelPicker } from '@overlay/chat-react'
import { Button, Command, CommandInput, CommandItem, CommandList, toast } from '@overlay/ui/primitives'
import { GroupedPanel, PanelHero } from '@/components/layout/GroupedPanel'
import { SettingsGroup, SettingsRow, SettingsSwitch } from '@/components/layout/SettingsList'
import { MODEL_RECOMMENDATIONS } from '@/shared/ai/gateway/model-data'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { dispatchChatDeleted } from '@/shared/chat/chat-title'
import { useLiveAutomation, useLiveAutomationRuns } from '@/hooks/use-live-automations'
import {
  browserTimeZone, formatRunTime, scheduleDraftFromSchedule, scheduleFromDraft, scheduleLabel, timeZoneLabel,
  type ScheduleDraft,
} from '../lib/automation-schedule'
import { AutomationAvatar, ScheduleFields, useAutomationAgents } from './AutomationComposerPickers'
import { InlineName, RunRow } from './AutomationDetailsPanel.parts'

export const AUTOMATION_PANEL_WIDTH = 380

export type AutomationModelField = {
  models: ChatModel[]
  modelId: string
  modelLabel: string
  onModelChange: (modelId: string) => void
  favoriteScope: string | null
  textModelsLoading: boolean
  isTextModelLocked?: (modelId: string) => boolean
  onLockedTextModelSelect?: (model: ChatModel) => void
}

const NO_RUNS: AutomationRunSummary[] = []
const RECENT_RUN_COUNT = 5

async function patchAutomation(body: Parameters<typeof overlayAppClient.automations.update>[0], failure: string) {
  try {
    const result = await overlayAppClient.automations.update(body)
    if (result.success === false) throw new Error(result.error || failure)
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : failure)
  }
}

/** A setting with a page of its own. */
type AutomationPage = 'schedule' | 'timezone'
const PAGE_TITLES: Record<AutomationPage, string> = { schedule: 'Schedule', timezone: 'Time zone' }

function AutomationDetails({ automation, model, page, onOpenPage }: {
  automation: AutomationDetail
  model: AutomationModelField
  page: AutomationPage | null
  onOpenPage: (page: AutomationPage | null) => void
}) {
  const router = useRouter()
  const runs = useLiveAutomationRuns(automation._id) ?? NO_RUNS
  const agents = useAutomationAgents()
  const timeZoneOptions = useMemo(() => supportedTimeZoneOptions(), [])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState<'toggle' | 'run' | 'delete' | null>(null)
  const timeZone = automation.timezone || browserTimeZone()
  const schedule = scheduleDraftFromSchedule(automation.schedule, timeZone)
  const enabled = automation.enabled !== false
  const agent = automation.agentId ? agents.find((entry) => entry.id === automation.agentId) : null

  const saveSchedule = (next: ScheduleDraft, nextTimeZone = timeZone) => patchAutomation({
    automationId: automation._id,
    schedule: scheduleFromDraft(next),
    timezone: nextTimeZone,
  }, 'Could not save the schedule.')

  const toggleEnabled = async (next: boolean) => {
    setBusy('toggle')
    await patchAutomation({ automationId: automation._id, action: next ? 'resume' : 'pause' }, next ? 'Could not resume the automation.' : 'Could not pause the automation.')
    setBusy(null)
  }

  const runNow = async () => {
    setBusy('run')
    try {
      await overlayAppClient.automations.runDurable(automation._id)
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Could not start a run.')
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    setBusy('delete')
    try {
      const response = await overlayAppClient.automations.deleteResponse({ automationId: automation._id })
      if (!response.ok) throw new Error('Could not delete the automation.')
      const payload = await overlayAppClient.automations.parseDeleteResponse(response).catch(() => ({ linkedConversationIds: [] }))
      for (const chatId of payload.linkedConversationIds ?? []) dispatchChatDeleted({ chatId })
      router.push('/app/automations')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete the automation.')
      setBusy(null)
    }
  }

  if (page === 'schedule') {
    return (
      <SettingsGroup>
        <div className="p-2"><ScheduleFields value={schedule} onChange={(next) => void saveSchedule(next)} /></div>
      </SettingsGroup>
    )
  }
  if (page === 'timezone') {
    return (
      <SettingsGroup>
        <Command className="bg-transparent">
          <CommandInput placeholder="Search time zones" />
          <CommandList className="max-h-none">
            {timeZoneOptions.map((option) => (
              <CommandItem key={option.value} value={option.label + ' ' + option.value} onSelect={() => { void saveSchedule(schedule, option.value); onOpenPage(null) }}>
                <span className="flex-1 truncate">{option.label}</span>
                {option.value === timeZone ? <Check size={14} /> : null}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </SettingsGroup>
    )
  }
  return (
    <>
      <SettingsGroup>
        <SettingsSwitch icon={Power} label={enabled ? 'Active' : 'Paused'} name="Active" checked={enabled} disabled={busy === 'toggle'} onCheckedChange={(next) => void toggleEnabled(next)}
          hint={!enabled
            ? 'Runs are off until you turn them back on'
            : automation.nextRunAt ? 'Next run: ' + formatRunTime(automation.nextRunAt) : 'Next run not scheduled'} />
        <SettingsRow icon={CirclePlay} label="Run now" disabled={busy === 'run'} onClick={() => void runNow()} />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow icon={CalendarClock} label="Schedule" value={scheduleLabel(schedule)} chevron onClick={() => onOpenPage('schedule')} />
        <SettingsRow icon={Globe} label="Time zone" value={timeZoneLabel(timeZone)} chevron onClick={() => onOpenPage('timezone')} />
        <SettingsRow icon={Bot} label="Agent" value={<><AutomationAvatar agent={agent} size={18} /><span className="truncate">{agent?.name ?? (automation.agentId ? 'Agent' : 'No agent')}</span></>} />
        {/* An agent automation runs on the agent's own model; only a chat automation has a model of its own. */}
        {automation.agentId ? <SettingsRow icon={Sparkles} label="Model" value="The agent’s model" /> : null}
      </SettingsGroup>
      {automation.agentId ? null : (
        <SettingsGroup title="Model">
          <div className="p-2">
            <ChatModelPicker
              placement="field"
              modelPickerLabel={model.modelLabel}
              selectableTextModels={model.models}
              selectedActModel={model.modelId}
              onToggleTextModel={model.onModelChange}
              isTextModelLocked={model.isTextModelLocked}
              onLockedTextModelSelect={model.onLockedTextModelSelect}
              favoriteScope={model.favoriteScope}
              modelRecommendations={MODEL_RECOMMENDATIONS}
              textModelsLoading={model.textModelsLoading}
              generationMode="text"
              lockedGenerationMode="text"
            />
          </div>
        </SettingsGroup>
      )}
      <SettingsGroup title="Recent runs" aria-label="Recent runs">
        {runs.length ? runs.slice(0, RECENT_RUN_COUNT).map((run) => (
          <RunRow
            key={run._id}
            run={run}
            onRetry={() => void patchAutomation({ automationId: automation._id, action: 'retry-run', runId: run._id }, 'Could not retry the run.')}
          />
        )) : <SettingsRow label={<span className="text-(--muted)">No runs yet</span>} />}
      </SettingsGroup>
      <SettingsGroup>
        {confirmDelete ? (
          <div className="flex min-h-[46px] items-center gap-2 px-4 py-2 text-[13px] text-(--muted)">
            <span className="flex-1">Delete this automation and its chat?</span>
            <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy === 'delete'}
              className="rounded-full text-red-600 hover:text-red-600 dark:text-red-400"
              onClick={() => void remove()}
            >
              Delete
            </Button>
          </div>
        ) : (
          <SettingsRow icon={Trash2} label={<span className="text-red-600 dark:text-red-400">Delete automation</span>} onClick={() => setConfirmDelete(true)} />
        )}
      </SettingsGroup>
    </>
  )
}

/** An automation's thread docks this panel where agent threads dock theirs. Live through every edit and run. */
export function AutomationDetailsPanel({ automation: initial, model, onClose }: {
  automation: AutomationDetail
  model: AutomationModelField
  onClose: () => void
}) {
  const live = useLiveAutomation(initial._id)
  const automation = live ?? initial
  const agents = useAutomationAgents()
  const agent = automation.agentId ? agents.find((entry) => entry.id === automation.agentId) : null
  const name = getAutomationDisplayName(automation)
  const timeZone = automation.timezone || browserTimeZone()
  const [page, setPage] = useState<AutomationPage | null>(null)
  return (
    <GroupedPanel
      label="Automation sidebar"
      pageKey={page ?? 'automation'}
      depth={page ? 1 : 0}
      title={page ? PAGE_TITLES[page] : name}
      titleAt={120}
      onBack={() => setPage(null)}
      onClose={onClose}
      className="pt-9"
    >
      {page ? null : (
        <PanelHero
          avatar={<AutomationAvatar agent={agent} size={72} />}
          title={(
            <InlineName
              value={name}
              onCommit={(next) => void patchAutomation({ automationId: automation._id, name: next }, 'Could not rename the automation.')}
            />
          )}
          subtitle={scheduleLabel(scheduleDraftFromSchedule(automation.schedule, timeZone))}
        />
      )}
      <AutomationDetails automation={automation} model={model} page={page} onOpenPage={setPage} />
    </GroupedPanel>
  )
}

/** Open by default on wide screens, like the agent sidebar. */
export function useAutomationPanelOpen() {
  return useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches)
}
