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
import { useWorkspace } from '../../contexts/WorkspaceContext'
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
import { createAutomation, updateAutomation } from '../../services/automationsService'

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
  const detail = useLiveResource(
    api.automations.browse.get,
    scope && id ? { workspaceId: scope, automationId: id as Id<'automations'> } : null,
  )
  const { theme } = useTheme()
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

function AutomationForm({ workspaceId, agentId, automation }: { workspaceId: string | null; agentId?: string; automation: AutomationSummary | null }) {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  const initialZone = safeTimeZone(automation?.timezone)
  const [schedule, setSchedule] = useState(() => automation ? scheduleDraftFromSchedule(automation.schedule, initialZone) : { ...DEFAULT_SCHEDULE_DRAFT, frequency: 'daily' as const })
  const change = (patch: Partial<typeof schedule>) => setSchedule((current) => ({ ...current, ...patch }))
  const [name, setName] = useState(automation?.name || automation?.title || '')
  const [instructions, setInstructions] = useState(automation?.instructions || automation?.instructionsMarkdown || '')
  const [timezone, setTimezone] = useState(initialZone)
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
      else await createAutomation({ ...input, enabled: true, ...(agentId ? { agentId } : {}) })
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

