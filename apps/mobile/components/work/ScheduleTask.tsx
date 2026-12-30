import React, { useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { Button, DatePicker, HStack, Host, Image as Symbol, Spacer, Text, Toggle } from '@expo/ui/swift-ui'
import { datePickerStyle } from '@expo/ui/swift-ui/modifiers'
import type { WorkItem } from '@overlay/app-core'
import { taskSpan } from '../../../../src/shared/work/dates'
import { validateWorkDates } from '../../../../src/shared/work/status'
import { applyDrag } from '../../../../src/shared/work/timeline'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useTheme } from '../../hooks/useTheme'
import { useWork } from '../../hooks/useWork'
import { useSwitchTint } from '../../lib/nativeControls'
import { fromWorkDate, toWorkDate } from '../../lib/work'
import { updateWork } from '../../services/workService'
import { AppForm, Section } from '../ui/AppForm'
import { workError } from './WorkParts'

/** A switch per date; turning it on reveals a compact native date picker. */
function WorkDateRows({
  start,
  due,
  onChange,
}: {
  start: string | null
  due: string | null
  onChange: (dates: { startDate: string | null; dueDate: string | null }) => void
}) {
  const switchTint = useSwitchTint()
  const today = toWorkDate(new Date())
  const row = (label: string, value: string | null, set: (next: string | null) => void) => (
    <>
      <Toggle modifiers={switchTint} label={label} isOn={Boolean(value)} onIsOnChange={(on) => set(on ? (value ?? today) : null)} />
      {value ? (
        <DatePicker
          title={label === 'Start date' ? 'Starts' : 'Due'}
          selection={fromWorkDate(value)}
          displayedComponents={['date']}
          onDateChange={(date) => set(toWorkDate(date))}
          modifiers={[datePickerStyle('compact')]}
        />
      ) : null}
    </>
  )
  return (
    <>
      {row('Start date', start, (startDate) => onChange({ startDate, dueDate: due }))}
      {row('Due date', due, (dueDate) => onChange({ startDate: start, dueDate }))}
    </>
  )
}

function FormShell({
  title,
  save,
  children,
}: {
  title: string
  save: { label: string; disabled: boolean; onPress: () => void }
  children: React.ReactNode
}) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="checkmark"
          variant="prominent"
          tintColor={theme.foreground as string}
          accessibilityLabel={save.label}
          disabled={save.disabled}
          onPress={save.onPress}
        />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
        <AppForm>{children}</AppForm>
      </Host>
    </>
  )
}

function Loading({ title }: { title: string }) {
  const { theme } = useTheme()
  return (
    <>
      <Stack.Screen options={{ title }} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={theme.muted as string} />
      </View>
    </>
  )
}

/** `/work/schedule?id=…` — dates for a task, opened from the timeline. */
export function ScheduleTaskScreen() {
  const params = useLocalSearchParams<{ id?: string; scope?: string }>()
  const scope = params.scope === 'personal' ? 'personal' : 'workspace'
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const data = useWork(workspaceId, scope, params.id)
  if (!data.item || !workspaceId) return <Loading title="Schedule" />
  return <ScheduleForm key={data.item.id} workspaceId={workspaceId} item={data.item} />
}

function ScheduleForm({ workspaceId, item }: { workspaceId: string; item: WorkItem }) {
  const router = useRouter()
  const [dates, setDates] = useState({ startDate: item.startDate ?? null, dueDate: item.dueDate ?? null })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const invalid = validateWorkDates(dates.startDate, dates.dueDate)
  const span = invalid ? null : taskSpan(dates.startDate, dates.dueDate)
  const shift = (days: number) => {
    if (!span) return
    const next = applyDrag(span, 'move', days)
    setDates({ startDate: next.start, dueDate: next.end })
  }
  async function save() {
    if (busy || invalid) return
    setBusy(true)
    setError(null)
    try {
      await updateWork(workspaceId, item.id, { ...dates, expectedUpdatedAt: item.updatedAt })
      router.back()
    } catch (reason) {
      setError(workError(reason, 'Unable to save these dates.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormShell title="Schedule" save={{ label: 'Save dates', disabled: busy || Boolean(invalid), onPress: () => void save() }}>
      <Section title={item.title} footer={invalid || error ? <Text>{invalid ?? error}</Text> : undefined}>
        <WorkDateRows start={dates.startDate} due={dates.dueDate} onChange={setDates} />
      </Section>
      {span ? (
        <Section>
          <Button onPress={() => shift(-1)}>
            <HStack spacing={12}>
              <Symbol systemName="arrow.left" size={17} />
              <Text>Move a day earlier</Text>
              <Spacer />
            </HStack>
          </Button>
          <Button onPress={() => shift(1)}>
            <HStack spacing={12}>
              <Symbol systemName="arrow.right" size={17} />
              <Text>Move a day later</Text>
              <Spacer />
            </HStack>
          </Button>
        </Section>
      ) : null}
    </FormShell>
  )
}

