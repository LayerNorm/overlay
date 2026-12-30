import React, { useMemo, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { DatePicker, Host, Picker, Text, TextField } from '@expo/ui/swift-ui'
import { AppForm, Section } from '../ui/AppForm'
import { datePickerStyle, lineLimit, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers'
import {
  safeTimeZone,
  supportedTimeZoneOptions,
  WEEKDAY_LABELS,
  type AutomationSummary,
} from '@overlay/app-core'
import { useTheme } from '../../hooks/useTheme'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { errorText } from '../../lib/errorText'
import type { EventRule } from './EventAutomation'
import { api, type Id } from '../../services/convexClient'
import { getRequestWorkspaceId } from '../../services/appApi'
import {
  DEFAULT_SCHEDULE_DRAFT,
  MAX_MONTH_DAY,
  SCHEDULE_FREQUENCIES,
  scheduleDraftFromSchedule,
  scheduleFromDraft,
  type ScheduleFrequency,
} from '../../../../src/shared/automations/schedule-draft'
import { changeEventAutomation, createAutomation, updateAutomation } from '../../services/automationsService'

const INTERVALS = [15, 30, 60, 120, 240, 360, 720]

function intervalLabel(minutes: number) {
  return minutes < 60 ? `${minutes} minutes` : minutes === 60 ? 'Hour' : `${minutes / 60} hours`
}
function timeToDate(time: string) {
  const [hour, minute] = time.split(':').map(Number)
  const date = new Date()
  date.setHours(hour || 0, minute || 0, 0, 0)
  return date
}
function dateToTime(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** `/automation-edit?id=…` — create or edit an automation in a native form sheet. `agentId` makes a new one that agent's. */
export function AutomationEditorScreen() {
  const { id, agentId } = useLocalSearchParams<{ id?: string; agentId?: string }>()
  const ready = useNativeDataReady()
  const { activeWorkspaceId } = useWorkspace()
  const scope = ready ? activeWorkspaceId : null
  const emailId = id?.startsWith('event:') ? id : null
  const emails = useLiveResource(api.automations.browse.eventRules, scope && emailId ? { workspaceId: scope } : null)
  const detail = useLiveResource(
    api.automations.browse.get,
    scope && id && !emailId ? { workspaceId: scope, automationId: id as Id<'automations'> } : null,
  )
  const { theme } = useTheme()
  const rule = emails.data?.find((row) => row._id === emailId)
  if (rule) return <EmailForm key={rule._id} rule={rule} />
  if (id && !detail.data) {
    return (
      <>
        <Stack.Screen options={{ title: 'Edit automation' }} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={theme.muted as string} />
        </View>
      </>
    )
  }
  return <AutomationForm key={detail.data?._id ?? 'new'} workspaceId={scope} agentId={agentId} automation={(detail.data as AutomationSummary | undefined) ?? null} />
}

/** The name and instructions of one that starts when an email arrives. */
function EmailForm({ rule }: { rule: EventRule }) {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  // What this edit began from: a newer save somewhere else is refused, not overwritten.
  const [start] = useState(rule)
  const [name, setName] = useState(start.name)
  const [instructions, setInstructions] = useState(start.instructions)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const complete = Boolean(name.trim() && instructions.trim())
  const save = async () => {
    if (saving || !complete) return
    setSaving(true)
    setError(null)
    try {
      await changeEventAutomation(start, { operation: 'edit', name: name.trim(), instructions: instructions.trim() })
      router.back()
    } catch (reason) {
      setError(errorText(reason, 'Could not save the automation.'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <Stack.Screen options={{ title: 'Edit automation' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" tintColor={theme.foreground as string} accessibilityLabel="Save automation" disabled={saving || !complete} onPress={() => void save()} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
        <AppForm>
          <Section footer={<Text>{error ?? 'Replies are saved as drafts in Gmail. Nothing is sent on its own.'}</Text>}>
            <TextField placeholder="Name" defaultValue={name} onValueChange={setName} />
            <TextField placeholder="How should it reply?" defaultValue={instructions} axis="vertical" onValueChange={setInstructions} modifiers={[lineLimit({ min: 6, max: 20 })]} />
          </Section>
        </AppForm>
      </Host>
    </>
  )
}

const NO_AGENT = 'overlay'

function AutomationForm({ workspaceId, agentId, automation }: { workspaceId: string | null; agentId?: string; automation: AutomationSummary | null }) {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  const initialZone = safeTimeZone(automation?.timezone)
  const [schedule, setSchedule] = useState(() => automation ? scheduleDraftFromSchedule(automation.schedule, initialZone) : { ...DEFAULT_SCHEDULE_DRAFT, frequency: 'daily' as const })
  const change = (patch: Partial<typeof schedule>) => setSchedule((current) => ({ ...current, ...patch }))
  const [name, setName] = useState(automation?.name || automation?.title || '')
  const [instructions, setInstructions] = useState(automation?.instructions || automation?.instructionsMarkdown || '')
  const [timezone, setTimezone] = useState(initialZone)
  const { mode } = useMode()
  // Who does it is chosen once: an automation's thread belongs to its agent.
  const [chosenAgent, setChosenAgent] = useState(agentId ?? NO_AGENT)
  const directory = useAgentDirectory(automation ? null : workspaceId, 0, mode)
  const agents = (directory.agents ?? []).filter((agent) => !agent.isDefault)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const zones = useMemo(() => supportedTimeZoneOptions(), [])
  const intervals = INTERVALS.includes(schedule.intervalMinutes) ? INTERVALS : [...INTERVALS, schedule.intervalMinutes].sort((a, b) => a - b)
  const complete = Boolean(name.trim() && instructions.trim())

  async function save() {
    if (saving || !complete || !workspaceId) return
    setSaving(true)
    setError(null)
    const input = {
      name: name.trim(),
      instructions: instructions.trim(),
      schedule: scheduleFromDraft(schedule),
      timezone,
    }
    try {
      if (automation) await updateAutomation(automation._id, input)
      else await createAutomation({ ...input, enabled: true, ...(chosenAgent !== NO_AGENT ? { agentId: chosenAgent } : {}) })
      if (getRequestWorkspaceId() === workspaceId) router.back()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the automation.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: automation ? 'Edit automation' : 'New automation' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="checkmark"
          variant="prominent"
          tintColor={theme.foreground as string}
          accessibilityLabel="Save automation"
          disabled={saving || !complete}
          onPress={() => void save()}
        />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
        <AppForm>
          <Section footer={error ? <Text>{error}</Text> : undefined}>
            <TextField placeholder="Name" defaultValue={name} onValueChange={setName} />
            <TextField
              placeholder="What should it do?"
              defaultValue={instructions}
              axis="vertical"
              onValueChange={setInstructions}
              modifiers={[lineLimit({ min: 4, max: 12 })]}
            />
          </Section>
          {!automation && !agentId && agents.length ? (
            <Section>
              <Picker label="Who does it" selection={chosenAgent} onSelectionChange={(value: string) => setChosenAgent(value)} modifiers={[pickerStyle('menu')]}>
                {[{ id: NO_AGENT, name: 'Overlay' }, ...agents].map((agent) => (
                  <Text key={agent.id} modifiers={[tag(agent.id)]}>{agent.name}</Text>
                ))}
              </Picker>
            </Section>
          ) : null}
          <Section title="Schedule">
            <Picker label="Repeats" selection={schedule.frequency} onSelectionChange={(frequency: ScheduleFrequency) => change({ frequency })} modifiers={[pickerStyle('menu')]}>
              {SCHEDULE_FREQUENCIES.map(({ frequency, label }) => (
                <Text key={frequency} modifiers={[tag(frequency)]}>{frequency === 'interval' ? 'Through the day' : label}</Text>
              ))}
            </Picker>
            {schedule.frequency === 'interval' ? (
              <Picker label="Every" selection={schedule.intervalMinutes} onSelectionChange={(intervalMinutes: number) => change({ intervalMinutes })} modifiers={[pickerStyle('menu')]}>
                {intervals.map((minutes) => (
                  <Text key={minutes} modifiers={[tag(minutes)]}>{intervalLabel(minutes)}</Text>
                ))}
              </Picker>
            ) : (
              <>
                {schedule.frequency === 'weekly' ? (
                  <Picker label="Day" selection={schedule.weekday} onSelectionChange={(weekday: number) => change({ weekday })} modifiers={[pickerStyle('menu')]}>
                    {WEEKDAY_LABELS.map((day, index) => (
                      <Text key={day} modifiers={[tag(index)]}>{day}</Text>
                    ))}
                  </Picker>
                ) : null}
                {schedule.frequency === 'monthly' ? (
                  <Picker label="Day of month" selection={schedule.monthDay} onSelectionChange={(monthDay: number) => change({ monthDay })} modifiers={[pickerStyle('menu')]}>
                    {Array.from({ length: Math.max(MAX_MONTH_DAY, schedule.monthDay) }, (_, index) => index + 1).map((day) => (
                      <Text key={day} modifiers={[tag(day)]}>{String(day)}</Text>
                    ))}
                  </Picker>
                ) : null}
                <DatePicker
                  title="Time"
                  selection={timeToDate(schedule.time)}
                  displayedComponents={['hourAndMinute']}
                  onDateChange={(date) => change({ time: dateToTime(date) })}
                  modifiers={[datePickerStyle('compact')]}
                />
              </>
            )}
            <Picker label="Time zone" selection={timezone} onSelectionChange={(value: string) => setTimezone(value)} modifiers={[pickerStyle('menu')]}>
              {zones.map((zone) => (
                <Text key={zone.value} modifiers={[tag(zone.value)]}>{zone.label}</Text>
              ))}
            </Picker>
          </Section>
        </AppForm>
      </Host>
    </>
  )
}

