import React, { useState } from 'react'
import { Keyboard, Pressable, ScrollView, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import type { WorkContext, WorkItem } from '@overlay/app-core'
import { formatWorkStartAt } from '../../../../src/shared/work/dates'
import { WORK_LIMITS, WORK_PRIORITY_LABELS } from '../../../../src/shared/work/status'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useTheme } from '../../hooks/useTheme'
import { useWork } from '../../hooks/useWork'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { availableWorkPeople, dependencyChoices, dueLabel, quickDates, toWorkDate, workRequest } from '../../lib/work'
import { getRequestWorkspaceId } from '../../services/appApi'
import { createWork } from '../../services/workService'
import { Fold } from '../motion/Fold'
import { showToast } from '../motion/Toast'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { Chip, Chips, WorkAvatar, workError, workFilter } from './WorkParts'
import { DateSheet, DependsSheet, ReviewerSheet, StartSheet } from './WorkSheets'

/** `/work/new`, a sheet over Work. */
export function NewTaskScreen() {
  const params = useLocalSearchParams<{ scope?: string; title?: string; assignee?: string }>()
  const scope = params.scope === 'personal' ? 'personal' : 'workspace'
  const router = useRouter()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const data = useWork(workspaceId, scope)
  const ready = Boolean(data.context && data.items)
  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" onPress={() => router.back()} />
      </Stack.Toolbar>
      <NewTaskForm
        key={workspaceId ?? ''}
        workspaceId={workspaceId}
        scope={scope}
        loaded={ready || Boolean(data.error) || data.context === null}
        context={data.context ?? null}
        items={data.items ?? []}
        initialTitle={params.title ?? ''}
        initialAssignee={params.assignee}
      />
    </>
  )
}

function NewTaskForm({ workspaceId, scope, loaded, context, items, initialTitle, initialAssignee }: {
  workspaceId: string | null
  scope: 'personal' | 'workspace'
  loaded: boolean
  context: WorkContext | null
  items: WorkItem[]
  initialTitle: string
  initialAssignee?: string
}) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const people = context ? availableWorkPeople(context.people, scope, context.principalId) : []
  const me = people.find((person) => person.principalId === context?.principalId)
  const others = people.filter((person) => person !== me)
  const [today] = useState(() => toWorkDate(new Date()))
  const [title, setTitle] = useState(initialTitle)
  const [description, setDescription] = useState('')
  const [picked, setAssignee] = useState(initialAssignee)
  const assignee = picked ?? me?.principalId ?? ''
  const [due, setDue] = useState<string | null>(today)
  const [start, setStart] = useState<string | null>(null)
  const [backlog, setBacklog] = useState(false)
  const [priority, setPriority] = useState<1 | 2 | 3>(2)
  const [blockedBy, setBlockedBy] = useState<string[]>([])
  const [reviewer, setReviewer] = useState<string | null>(null)
  const [startAt, setStartAt] = useState<number | null>(null)
  const [more, setMore] = useState(false)
  const [sheet, setSheet] = useState<'due' | 'start' | 'reviewer' | 'agent-start' | 'priority' | 'depends' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const agent = people.find((person) => person.principalId === assignee && person.type === 'agent')
  const days = quickDates(today)
  const choices = dependencyChoices(items)
  const ready = Boolean(title.trim()) && loaded && !busy

  async function create() {
    if (!ready) return
    setError(null)
    try {
      const input = workRequest(`${title}\n${description}`, {
        scope,
        status: backlog ? 'backlog' : 'todo',
        priority,
        blockedBy,
        ...(assignee ? { assigneePrincipalId: assignee } : {}),
        ...(reviewer ? { reviewerUserId: reviewer } : {}),
        // Only an agent starts by itself.
        ...(agent && startAt ? { startAt } : {}),
        ...(start ? { startDate: start } : {}),
        ...(due ? { dueDate: due } : {}),
      })
      if (!workspaceId) throw new Error('Choose a workspace to continue.')
      setBusy(true)
      await createWork(workspaceId, input)
      if (getRequestWorkspaceId() !== workspaceId) return
      hapticNotify()
      // It isn't yours to do, so show it where it went.
      if (assignee && assignee !== me?.principalId) workFilter.set('all')
      router.back()
      showToast({ text: agent ? `Given to ${agent.displayName}` : 'Task added', icon: 'checkmark' })
    } catch (reason) {
      setError(workError(reason, 'Could not add this task. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  const label = { color: theme.muted, fontSize: 14, fontFamily: 'GeistMedium', paddingBottom: 8 }
  const field = { borderRadius: 24, borderCurve: 'continuous' as const, paddingHorizontal: 18, backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontFamily: 'Geist', fontSize: 17 }
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" tintColor={theme.foreground as string} accessibilityLabel="Create task" disabled={!ready} onPress={() => void create()} />
      </Stack.Toolbar>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        // While the sheet is still rising it measures wrong and hides the title. The form only needs it once More is open.
        automaticallyAdjustKeyboardInsets={more}
        // Without this, React Native takes the space under the bar away when the keyboard opens.
        scrollToOverflowEnabled
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40, gap: 20 }}
      >
        <TextInput
          accessibilityLabel="Task"
          placeholder="What needs doing?"
          placeholderTextColor={theme.muted}
          autoFocus
          returnKeyType="done"
          submitBehavior="submit"
          maxLength={WORK_LIMITS.title}
          defaultValue={initialTitle}
          onChangeText={setTitle}
          onSubmitEditing={() => void create()}
          style={{ ...field, height: 52 }}
        />
        {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, paddingHorizontal: 6 }}>{error}</T> : null}
        <View>
          <T accessibilityRole="header" style={{ ...label, paddingHorizontal: 6 }}>Who does it</T>
          <Chips>
            {[...(me ? [me] : []), ...others.filter((person) => person.type === 'agent'), ...others.filter((person) => person.type === 'human')].map((person) => {
              const chosen = person.principalId === assignee
              return (
                <Chip
                  key={person.principalId}
                  label={person === me ? 'You' : person.displayName}
                  picture={<WorkAvatar person={person} size={28} foreground={chosen ? (isDark ? '#f5f5f5' : '#ffffff') : undefined} />}
                  chosen={chosen}
                  onPress={() => setAssignee(person.principalId)}
                />
              )
            })}
            <Chip label="Nobody yet" chosen={loaded && !assignee} onPress={() => setAssignee('')} />
          </Chips>
          {agent ? <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 6, paddingTop: 8 }}>{blockedBy.length ? `${agent.displayName} starts when what it depends on is done.` : startAt ? `${agent.displayName} starts ${formatWorkStartAt(startAt)}.` : `${agent.displayName} starts right away.`}</T> : null}
        </View>
        <View>
          <T accessibilityRole="header" style={{ ...label, paddingHorizontal: 6 }}>When</T>
          <Chips>
            {days.map((day) => <Chip key={day.date} label={day.label} chosen={day.date === due} onPress={() => setDue(day.date)} />)}
            {due && !days.some((day) => day.date === due) ? <Chip label={dueLabel(due, today)} chosen onPress={() => setSheet('due')} /> : null}
            <Chip label="No date" chosen={!due} onPress={() => setDue(null)} />
          </Chips>
        </View>
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More"
            accessibilityState={{ expanded: more }}
            onPress={() => {
              hapticSelect()
              Keyboard.dismiss()
              setMore(!more)
            }}
            style={({ pressed }) => ({ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, opacity: pressed ? 0.6 : 1 })}
          >
            <T style={{ color: theme.muted, fontSize: 16, fontFamily: 'GeistMedium' }}>More</T>
            <Image alt="" source={more ? 'sf:chevron.up' : 'sf:chevron.down'} style={{ width: 13, height: 13 }} contentFit="contain" tintColor={theme.muted as string} />
          </Pressable>
          <Fold open={more}>
            <View style={{ gap: 14, paddingTop: 4 }}>
              <TextInput
                accessibilityLabel="Description"
                placeholder="Describe a good result"
                placeholderTextColor={theme.muted}
                multiline
                scrollEnabled={false}
                maxLength={WORK_LIMITS.description}
                value={description}
                onChangeText={setDescription}
                style={{ ...field, minHeight: 104, paddingTop: 15, paddingBottom: 15, lineHeight: 24, textAlignVertical: 'top' }}
              />
              <Group>
                <GroupRow symbol="flag" title="Priority" value={WORK_PRIORITY_LABELS[priority]} onPress={() => setSheet('priority')} />
                <GroupRow symbol="calendar" title="Due" value={due ? dueLabel(due, today) : 'No date'} onPress={() => setSheet('due')} />
                <GroupRow symbol="play" title="Starts" value={start ? dueLabel(start, today) : 'No date'} onPress={() => setSheet('start')} />
                {agent ? <GroupRow symbol="clock" title="Agent starts" value={startAt ? formatWorkStartAt(startAt) : 'Right away'} onPress={() => setSheet('agent-start')} /> : null}
                <GroupRow symbol="eye" title="Reviewer" value={people.find((person) => person.userId && person.userId === reviewer)?.displayName ?? 'No one'} onPress={() => setSheet('reviewer')} />
                {choices.length ? <GroupRow symbol="link" title="Depends on" value={blockedBy.length ? `${blockedBy.length} ${blockedBy.length === 1 ? 'task' : 'tasks'}` : 'Nothing'} onPress={() => setSheet('depends')} /> : null}
                <GroupRow symbol="tray" title="Keep in the backlog" on={backlog} onToggle={setBacklog} />
              </Group>
            </View>
          </Fold>
        </View>
      </ScrollView>
      <ChoiceSheet visible={sheet === 'priority'} title="Priority" onClose={() => setSheet(null)}>
        <Group inset={16}>
          {([3, 2, 1] as const).map((value) => <GroupRow key={value} title={WORK_PRIORITY_LABELS[value]} chosen={value === priority} chevron={false} onPress={() => { setSheet(null); setPriority(value) }} />)}
        </Group>
      </ChoiceSheet>
      <DateSheet visible={sheet === 'due'} title="Due" value={due} today={today} onChoose={setDue} onClose={() => setSheet(null)} />
      <DateSheet visible={sheet === 'start'} title="Starts" value={start} today={today} onChoose={setStart} onClose={() => setSheet(null)} />
      <ReviewerSheet visible={sheet === 'reviewer'} people={people} value={reviewer} onChoose={setReviewer} onClose={() => setSheet(null)} />
      <StartSheet visible={sheet === 'agent-start'} value={startAt} onChoose={setStartAt} onClose={() => setSheet(null)} />
      <DependsSheet visible={sheet === 'depends'} choices={choices} value={blockedBy} onDone={(ids) => { setBlockedBy(ids); setSheet(null) }} />
    </>
  )
}
