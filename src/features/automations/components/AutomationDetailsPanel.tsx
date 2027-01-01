'use client'

import { patchAutomation } from '../lib/patch-automation'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bot, CalendarClock, Check, CirclePlay, Cloud, Globe, Laptop, Plus, Power, Sparkles, Trash2 } from 'lucide-react'
import type { AutomationDetail, AutomationRunSummary } from '@overlay/app-core'
import { getAutomationDisplayName, supportedTimeZoneOptions } from '@overlay/app-core/automations'
import type { ChatModel } from '@overlay/chat-core'
import { ChatModelPicker } from '@overlay/chat-react'
import { Button, Command, CommandInput, CommandItem, CommandList, toast } from '@overlay/ui/primitives'
import { GroupedPanel, PanelHero } from '@/components/layout/GroupedPanel'
import { SettingsChoice, SettingsGroup, SettingsRow, SettingsSwitch } from '@/components/layout/SettingsList'
import { MODEL_RECOMMENDATIONS } from '@/shared/ai/gateway/model-data'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { dispatchChatDeleted } from '@/shared/chat/chat-title'
import { useLiveAutomation, useLiveAutomationRuns } from '@/hooks/use-live-automations'
import {
  browserTimeZone, formatRunTime, scheduleDraftFromSchedule, scheduleFromDraft, scheduleLabel, timeZoneLabel,
  type ScheduleDraft,
} from '@/shared/automations/schedule-draft'
import { AutomationAvatar, ScheduleFields, useAutomationAgents } from './AutomationComposerPickers'
import { InlineName, RunRow } from './AutomationDetailsPanel.parts'
import type { AutomationPlace } from './useAutomationPlace'
import { openConnectAi } from '@/components/desktop/connect-ai'

export const AUTOMATION_PANEL_WIDTH = 380

/** What the AI the person connected can run on this computer. */
export type OwnModels = { models: readonly { id: string; name: string; included: boolean }[]; nameOf(modelId: string): string; runs(modelId: string): string }

export type AutomationModelField = {
  own: OwnModels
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

/** A setting with a page of its own. */
type AutomationPage = 'schedule' | 'timezone' | 'place' | 'model'
const PAGE_TITLES: Record<AutomationPage, string> = { schedule: 'Schedule', timezone: 'Time zone', place: 'Runs on', model: 'Model' }

/** The models the person's own AI gives an automation on this computer. */
function OwnModelPage({ automation, own: { models, runs }, onDone }: { automation: AutomationDetail; own: OwnModels; onDone: () => void }) {
  const save = (modelId: string) => void patchAutomation({ automationId: automation._id, modelId }, 'Could not save the model.')
  return (
    <>
      {models.length ? (
        <SettingsGroup>
          {models.map(({ id, name, included }) => (
            <SettingsChoice key={id} label={name} hint={included ? 'Included' : 'Your key'} selected={id === (automation.modelId && runs(automation.modelId))}
              onClick={() => { save(id); onDone() }} />
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup>
        <SettingsRow icon={Plus} label={models.length ? 'Connect another AI' : 'Connect your AI'} onClick={() => openConnectAi({ onModel: save })} />
      </SettingsGroup>
    </>
  )
}

function OwnModelRow({ automation, own, onClick }: { automation: AutomationDetail; own: OwnModels; onClick?: () => void }) {
  // An agent automation runs on the agent's own model.
  if (automation.agentId) return null
  return <SettingsRow icon={Sparkles} label="Model" value={automation.modelId ? own.nameOf(automation.modelId) : 'Overlay’s model'} chevron={Boolean(onClick)} onClick={onClick} />
}

function PlacePage({ local, place }: { local: boolean; place: AutomationPlace }) {
  return (
    <SettingsGroup note={local ? 'Runs while your computer is awake and Overlay is open. If it misses a run, it does it once when you’re back.'
      : 'Cloud runs work even when your computer is off. They need a paid plan.'}>
      {local || place.moveHere ? (
        <SettingsChoice icon={Laptop} label={local ? place.name : 'This computer'} hint="Free, with your own AI" selected={local} disabled={place.busy}
          onClick={() => { if (!local) place.moveHere?.() }} />
      ) : null}
      <SettingsChoice icon={Cloud} label="Cloud" hint={place.cloudNeedsPlan ? 'Needs a paid plan' : undefined} selected={!local} disabled={place.busy}
        onClick={() => { if (local) place.moveToCloud() }} />
    </SettingsGroup>
  )
}

function PlaceRow({ local, place, onOpen }: { local: boolean; place: AutomationPlace; onOpen(): void }) {
  const canChange = local || Boolean(place.moveHere)
  return (
    <SettingsRow icon={local ? Laptop : Cloud} label="Runs on" value={local ? place.name : 'Cloud'} chevron={canChange} onClick={canChange ? onOpen : undefined} />
  )
}

function AutomationDetails({ automation, model, place, page, onOpenPage }: {
  automation: AutomationDetail
  place: AutomationPlace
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
  const local = Boolean(automation.localEnvironmentId)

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
      if (local && !place.here) toast.success(`It runs when Overlay is open on ${place.name}.`)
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
      if (local) await place.forgetThread()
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
  if (page === 'place') return <PlacePage local={local} place={place} />
  if (page === 'model') return <OwnModelPage automation={automation} own={model.own} onDone={() => onOpenPage(null)} />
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
        <PlaceRow local={local} place={place} onOpen={() => onOpenPage('place')} />
        <SettingsRow icon={CalendarClock} label="Schedule" value={scheduleLabel(schedule)} chevron onClick={() => onOpenPage('schedule')} />
        <SettingsRow icon={Globe} label="Time zone" value={timeZoneLabel(timeZone)} chevron onClick={() => onOpenPage('timezone')} />
        <SettingsRow icon={Bot} label="Agent" value={<><AutomationAvatar agent={agent} size={18} /><span className="truncate">{agent?.name ?? (automation.agentId ? 'Agent' : 'No agent')}</span></>} />
        {/* An agent automation runs on the agent's own model; only a chat automation has a model of its own. */}
        {automation.agentId ? <SettingsRow icon={Sparkles} label="Model" value="The agent’s model" /> : null}
        {local ? <OwnModelRow automation={automation} own={model.own} onClick={place.here ? () => onOpenPage('model') : undefined} /> : null}
      </SettingsGroup>
      {automation.agentId || local ? null : (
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
export function AutomationDetailsPanel({ automation: initial, model, place, onClose }: {
  automation: AutomationDetail
  place: AutomationPlace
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
      <AutomationDetails automation={automation} model={model} place={place} page={page} onOpenPage={setPage} />
    </GroupedPanel>
  )
}

/** Open by default on wide screens, like the agent sidebar. */
export function useAutomationPanelOpen() {
  return useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches)
}
