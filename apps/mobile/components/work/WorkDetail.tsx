import React, { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack } from 'expo-router'
import type { UpdateWorkItemRequest, WorkContext, WorkEvent, WorkItem, WorkStatus } from '@overlay/app-core'
import { describeWorkEmailStart } from '../../../../src/shared/work/dates'
import { validateWorkDates, WORK_LIMITS, WORK_PRIORITY_LABELS } from '../../../../src/shared/work/status'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticNotify } from '../../lib/haptics'
import {
  actorName, availableWorkPeople, commentBody, dependencyChoices, describeEvent, dueLabel, dueOn, formatAgo, indexPeople, toWorkDate, WORK_STATUS_LABELS, WORK_STATUSES,
} from '../../lib/work'
import type { WorkThread } from '../../services/workService'
import { showToast } from '../motion/Toast'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { SkeletonRows } from '../ui/Skeleton'
import { SlideButton } from './SlideButton'
import { TaskCheck } from './TaskRow'
import { WorkMarkdown } from './WorkMarkdown'
import { useWorkClock, WorkAvatar } from './WorkParts'
import { DateSheet, DependsSheet, PersonSheet } from './WorkSheets'

const THREAD_STATES = { working: 'Working on it', finished: 'Finished', stopped: 'Stopped' } as const

type Sheet = 'status' | 'who' | 'due' | 'start' | 'priority' | 'depends'

/** One task on one page: what, who, when, what the agent is doing now, and everything that has happened. */
export function WorkDetailView({ item: live, items, context, events, thread, step, onThread, onPatch, onStatus, onComment, onMoveToWorkspace, onArchive, busy, error, editable = true }: {
  item: WorkItem
  items: WorkItem[]
  context: WorkContext
  events?: WorkEvent[]
  thread?: WorkThread
  /** What the agent is doing at this moment. */
  step?: string
  onThread: (id: string) => void
  onPatch: (patch: UpdateWorkItemRequest) => Promise<boolean>
  onStatus: (status: WorkStatus) => Promise<boolean>
  onComment: (body: string) => Promise<boolean>
  /** Personal tasks only: moves the task into the workspace (one-way). */
  onMoveToWorkspace?: () => void
  onArchive?: () => void
  busy: boolean
  error?: string | null
  editable?: boolean
}) {
  const { theme, isDark } = useTheme()
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [editing, setEditing] = useState(false)
  const [validation, setValidation] = useState<string | null>(null)
  // What you just changed shows at once, until the live task catches up or the change fails.
  const [shown, setShown] = useState<{ patch: Partial<WorkItem>; at: number } | null>(null)
  const item = shown?.at === live.updatedAt ? { ...live, ...shown.patch } : live
  const title = useRef<TextInput>(null)
  const description = useRef<TextInput>(null)
  const now = useWorkClock()
  const today = toWorkDate(new Date(now))
  const people = indexPeople(context.people)
  const activityPeople = { ...people, viewerPrincipalId: context.principalId }
  const person = context.people.find((entry) => entry.principalId === item.assigneePrincipalId)
  const done = item.status === 'done'
  const proposal = editable && item.status === 'proposed' && !item.archivedAt
  const message = validation ?? error

  const save = async (patch: Partial<WorkItem>, run: () => Promise<boolean>) => {
    if (busy) return false
    setValidation(null)
    setShown({ patch, at: live.updatedAt })
    const ok = await run()
    if (!ok) setShown(null)
    return ok
  }
  const patch = (change: UpdateWorkItemRequest & Partial<WorkItem>) => save(change, () => onPatch(change))
  const setStatus = (status: WorkStatus) => save({ status }, () => onStatus(status))
  const toggle = () => {
    const before = item.status
    if (done) hapticImpact()
    else hapticNotify()
    void setStatus(done ? 'todo' : 'done').then((ok) => {
      if (ok && !done) showToast({ text: 'Done', icon: 'checkmark', undo: () => void onStatus(before) })
    })
  }
  const setDates = (dates: { startDate: string | null; dueDate: string | null }) => {
    const invalid = validateWorkDates(dates.startDate, dates.dueDate)
    if (invalid) setValidation(invalid)
    else void patch(dates)
  }
  const pick = (next: Sheet) => editable ? () => setSheet(next) : undefined
  const waitsOn = item.blockedBy.map((id) => items.find((task) => task.id === id)?.title ?? 'Another task')
  const day = (date: string | null) => (date ? dueLabel(date, today) : 'No date')
  const footnote = thread && !thread.visible ? 'It is being done in the assigner’s thread.'
    : !thread && item.threadId ? 'Continues in the thread it came from.'
    : item.assignmentExecution?.status === 'failed' ? 'The agent could not start. Choose it again to retry.'
    : undefined

  return (
    <>
      {/* iOS 26 goes back on a rightward drag anywhere on a page, which took the slider's drag. While it shows, only the
          edge swipe goes back; undefined restores the system default. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: proposal ? false : undefined }} />
      {editing ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="checkmark"
            variant="prominent"
            tintColor={theme.foreground as string}
            accessibilityLabel="Done"
            onPress={() => { title.current?.blur(); description.current?.blur() }}
          />
        </Stack.Toolbar>
      ) : editable && (onArchive || (onMoveToWorkspace && item.scope === 'personal')) ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Task options">
            {onMoveToWorkspace && item.scope === 'personal' ? (
              <Stack.Toolbar.MenuAction icon="building.2" disabled={busy} onPress={onMoveToWorkspace}>
                Move to workspace
              </Stack.Toolbar.MenuAction>
            ) : null}
            {onArchive ? (
              <Stack.Toolbar.MenuAction icon="archivebox" disabled={busy} onPress={onArchive}>
                Archive
              </Stack.Toolbar.MenuAction>
            ) : null}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        scrollToOverflowEnabled
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 20 }}
      >
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 2 }}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={done ? 'Reopen task' : 'Mark task done'}
              accessibilityState={{ checked: done, disabled: !editable || proposal }}
              disabled={!editable || proposal}
              hitSlop={10}
              onPress={toggle}
              style={{ paddingTop: 1 }}
            >
              <TaskCheck status={item.status} size={28} />
            </Pressable>
            <EditableText
              field={title}
              label="Title"
              value={item.title}
              editable={editable}
              required
              maxLength={WORK_LIMITS.title}
              onEditing={setEditing}
              onSave={(text) => void patch({ title: text })}
              onRefused={() => setValidation('Give the task a title.')}
              style={{ flex: 1, fontFamily: 'GeistSemibold', fontSize: 24, lineHeight: 30, letterSpacing: -0.5, color: done ? theme.muted : theme.foreground, textDecorationLine: done ? 'line-through' : 'none' }}
            />
          </View>
          <Description field={description} value={item.description ?? ''} editable={editable} onEditing={setEditing} onSave={(text) => void patch({ description: text || null })} />
        </View>

        {proposal ? (
          <View style={{ gap: 12, padding: 16, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
            {item.proposal?.reason ? <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>{item.proposal.reason}</T> : null}
            <SlideButton
              key={item.id}
              label="Slide to approve"
              busyLabel="Approving…"
              accessibilityLabel="Approve proposal"
              hint="Moves this task to Todo for the assignee to start"
              disabled={busy || editing}
              onConfirm={() => onPatch({ status: 'todo' })}
            />
          </View>
        ) : null}

        {message ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, paddingHorizontal: 16 }}>{message}</T> : null}

        <Group>
          <GroupRow symbol="circle.lefthalf.filled" title="Status" value={WORK_STATUS_LABELS[item.status]} onPress={pick('status')} />
          <GroupRow picture={<View style={{ width: 20, alignItems: 'center' }}><WorkAvatar person={person} size={24} /></View>} title="Who" value={person?.displayName ?? 'Nobody yet'} onPress={pick('who')} />
          <GroupRow symbol="calendar" title="Due" value={day(item.dueDate)} onPress={pick('due')} />
          <GroupRow symbol="play" title="Starts" value={day(item.startDate)} onPress={pick('start')} />
          <GroupRow symbol="flag" title="Priority" value={WORK_PRIORITY_LABELS[item.priority]} onPress={pick('priority')} />
          <GroupRow
            symbol="link"
            title="Depends on"
            detail={waitsOn.length ? waitsOn.join(', ') : undefined}
            value={waitsOn.length ? undefined : 'Nothing'}
            onPress={pick('depends')}
          />
          {item.startOnEmail ? (
            <GroupRow
              symbol="envelope"
              title="Starts with an email"
              detail={item.startOnEmail.arrived ? `Arrived from ${item.startOnEmail.arrived.sender || 'Gmail'}, starting now` : describeWorkEmailStart(item.startOnEmail)}
            />
          ) : null}
        </Group>

        {thread?.visible ? (
          <Group label={thread.state === 'working' ? 'Right now' : 'Thread'} inset={60}>
            <GroupRow
              picture={person?.type === 'agent' ? <WorkAvatar person={person} size={34} working={thread.state === 'working'} /> : undefined}
              symbol="bubble.left"
              title={(thread.state === 'working' && step) || THREAD_STATES[thread.state]}
              detail={thread.title}
              onPress={() => onThread(thread.conversationId)}
            />
          </Group>
        ) : footnote ? <Hint>{footnote}</Hint> : null}

          <Group label="Activity" inset={16}>
            {events?.map((event) => {
              const who = actorName(event, activityPeople)
              const comment = commentBody(event)
              const at = agoLabel(event.createdAt, now)
              return <EventRow key={event.id} text={comment ?? `${who} ${describeEvent(event, activityPeople) ?? 'updated this'}`} detail={comment === null ? at : `${who} · ${at}`} />
            })}
            {events && !events.length ? <EventRow text="Nothing yet" /> : null}
            {events ? null : <View style={{ padding: 16 }}><SkeletonRows rows={2} /></View>}
            {editable ? <CommentField busy={busy} onSend={onComment} /> : null}
          </Group>
      </ScrollView>

      <ChoiceSheet visible={sheet === 'status'} title="Status" onClose={() => setSheet(null)}>
        <Group inset={16}>
          {WORK_STATUSES.filter((status) => status !== 'proposed' || item.status === 'proposed').map((status) => (
            <GroupRow key={status} title={WORK_STATUS_LABELS[status]} chosen={status === item.status} chevron={false} onPress={() => { setSheet(null); if (status !== item.status) void setStatus(status) }} />
          ))}
        </Group>
      </ChoiceSheet>
      <ChoiceSheet visible={sheet === 'priority'} title="Priority" onClose={() => setSheet(null)}>
        <Group inset={16}>
          {([3, 2, 1] as const).map((priority) => (
            <GroupRow key={priority} title={WORK_PRIORITY_LABELS[priority]} chosen={priority === item.priority} chevron={false} onPress={() => { setSheet(null); if (priority !== item.priority) void patch({ priority }) }} />
          ))}
        </Group>
      </ChoiceSheet>
      <PersonSheet
        visible={sheet === 'who'}
        people={availableWorkPeople(context.people, item.scope, context.principalId)}
        value={item.assigneePrincipalId}
        onChoose={(assigneePrincipalId) => void patch({ assigneePrincipalId })}
        onClose={() => setSheet(null)}
      />
      <DateSheet visible={sheet === 'due'} title="Due" value={item.dueDate} today={today} onChoose={(date) => setDates(dueOn(item, date))} onClose={() => setSheet(null)} />
      <DateSheet visible={sheet === 'start'} title="Starts" value={item.startDate} today={today} onChoose={(startDate) => setDates({ startDate, dueDate: item.dueDate })} onClose={() => setSheet(null)} />
      <DependsSheet
        visible={sheet === 'depends'}
        choices={dependencyChoices(items, item.id)}
        value={item.blockedBy}
        onDone={(blockedBy) => {
          setSheet(null)
          if (blockedBy.length !== item.blockedBy.length || blockedBy.some((id) => !item.blockedBy.includes(id))) void patch({ blockedBy })
        }}
      />
    </>
  )
}

function agoLabel(at: number, now: number) {
  const ago = formatAgo(at, now)
  return /^\d+[mhd]$/.test(ago) ? `${ago} ago` : ago.charAt(0).toUpperCase() + ago.slice(1)
}

function EventRow({ text, detail }: { text: string; detail?: string }) {
  const { theme } = useTheme()
  return (
    <View accessible style={{ minHeight: 52, justifyContent: 'center', gap: 2, paddingHorizontal: 16, paddingVertical: 10 }}>
      <T style={{ color: theme.foreground, fontSize: 16, lineHeight: 22 }}>{text}</T>
      {detail ? <T style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{detail}</T> : null}
    </View>
  )
}

function CommentField({ busy, onSend }: { busy: boolean; onSend: (body: string) => Promise<boolean> }) {
  const { theme, isDark } = useTheme()
  const [text, setText] = useState('')
  const ready = Boolean(text.trim()) && !busy
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingLeft: 16, paddingRight: 8 }}>
      <TextInput
        accessibilityLabel="Add a comment"
        placeholder="Add a comment"
        placeholderTextColor={theme.muted}
        multiline
        maxLength={WORK_LIMITS.comment}
        value={text}
        onChangeText={setText}
        style={{ flex: 1, maxHeight: 160, paddingTop: 15, paddingBottom: 15, fontFamily: 'Geist', fontSize: 16, color: theme.foreground }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send comment"
        accessibilityState={{ disabled: !ready }}
        disabled={!ready}
        hitSlop={6}
        onPress={() => {
          hapticImpact()
          void onSend(text.trim()).then((ok) => { if (ok) setText('') })
        }}
        style={{ width: 36, height: 52, alignItems: 'center', justifyContent: 'center', opacity: ready ? 1 : 0.3 }}
      >
        <Image alt="" source="sf:arrow.up.circle.fill" style={{ width: 28, height: 28 }} contentFit="contain" tintColor={isDark ? '#a1a1aa' : (theme.foreground as string)} />
      </Pressable>
    </View>
  )
}

/** Words edited where they stand. They save when you leave them. */
function EditableText({ field, label, value, placeholder, editable, required = false, maxLength, onEditing, onSave, onRefused, style, autoFocus }: {
  field: React.RefObject<TextInput | null>
  label: string
  value: string
  placeholder?: string
  editable: boolean
  required?: boolean
  maxLength: number
  onEditing: (editing: boolean) => void
  onSave: (value: string) => void
  onRefused?: () => void
  style: React.ComponentProps<typeof TextInput>['style']
  autoFocus?: boolean
}) {
  const { theme } = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef(() => {})
  const commit = () => {
    if (draft === null) return
    const text = required ? draft.replace(/\s+/g, ' ').trim() : draft.trimEnd()
    if (!text && required) onRefused?.()
    else if (text !== value) onSave(text)
  }
  useEffect(() => { latest.current = commit })
  // Going back while still typing keeps what was typed.
  useEffect(() => () => latest.current(), [])
  if (!editable) return <T accessibilityRole="header" style={style}>{value}</T>
  return (
    <TextInput
      ref={field}
      accessibilityLabel={label}
      autoFocus={autoFocus}
      multiline
      scrollEnabled={false}
      submitBehavior={required ? 'blurAndSubmit' : 'newline'}
      returnKeyType={required ? 'done' : 'default'}
      placeholder={placeholder}
      placeholderTextColor={theme.muted}
      maxLength={maxLength}
      value={draft ?? value}
      onChangeText={setDraft}
      onFocus={() => onEditing(true)}
      onBlur={() => { commit(); latest.current = () => {}; setDraft(null); onEditing(false) }}
      style={[{ paddingTop: 0, paddingBottom: 0 }, style]}
    />
  )
}

/** Formatted while you read it; its Markdown while you edit it. */
function Description({ field, value, editable, onEditing, onSave }: {
  field: React.RefObject<TextInput | null>
  value: string
  editable: boolean
  onEditing: (editing: boolean) => void
  onSave: (value: string) => void
}) {
  const { theme } = useTheme()
  const [open, setOpen] = useState(false)
  const empty = editable ? 'Describe what a good result looks like.' : 'No description.'
  if (open) return (
    <EditableText
      field={field}
      label="Description"
      value={value}
      placeholder={empty}
      editable
      autoFocus
      maxLength={WORK_LIMITS.description}
      onEditing={(now) => { onEditing(now); if (!now) setOpen(false) }}
      onSave={onSave}
      style={{ paddingHorizontal: 2, fontFamily: 'Geist', fontSize: 16.5, lineHeight: 24, color: theme.foreground }}
    />
  )
  return (
    <Pressable
      accessibilityRole={editable ? 'button' : 'text'}
      accessibilityLabel={value || empty}
      accessibilityHint={editable ? 'Edits the description' : undefined}
      disabled={!editable}
      onPress={() => setOpen(true)}
      style={{ paddingHorizontal: 2 }}
    >
      {value ? <WorkMarkdown text={value} theme={theme} fontSize={16.5} /> : <T style={{ color: theme.muted, fontSize: 16.5, lineHeight: 24 }}>{empty}</T>}
    </Pressable>
  )
}
