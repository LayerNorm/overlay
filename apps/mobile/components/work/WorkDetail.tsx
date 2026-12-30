import React, { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { Stack } from 'expo-router'
import type { UpdateWorkItemRequest, WorkContext, WorkEvent, WorkItem, WorkStatus } from '@overlay/app-core'
import { describeWorkEmailStart, formatWorkStartAt } from '../../../../src/shared/work/dates'
import { eligibleParents } from '../../../../src/shared/work/placement'
import { reviewerOf, sortByRank } from '../../../../src/shared/work/query'
import { validateWorkDates, WORK_LIMITS, WORK_PRIORITY_LABELS } from '../../../../src/shared/work/status'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticNotify } from '../../lib/haptics'
import {
  actorName, availableWorkPeople, blockedReason, commentBody, describeEvent, dueLabel, dueOn, formatAgo, indexPeople, toWorkDate, WORK_STATUS_LABELS, WORK_STATUSES,
} from '../../lib/work'
import type { WorkThread } from '../../services/workService'
import { showToast } from '../motion/Toast'
import { T } from '../shell/primitives'
import { CardButton } from '../chat/cards'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { SkeletonRows } from '../ui/Skeleton'
import { SlideButton } from './SlideButton'
import { TaskCheck } from './TaskRow'
import { WorkMarkdown } from './WorkMarkdown'
import { useWorkClock, WorkAvatar } from './WorkParts'
import { DateSheet, DismissSheet, ParentSheet, PersonSheet, ReviewerSheet, StartSheet, WordsSheet } from './WorkSheets'
import { AddField, DoneWhen, Related, Subtasks, WaitsOn } from './TaskSections'

const THREAD_STATES = { working: 'Working on it', finished: 'Finished', stopped: 'Stopped' } as const

type Sheet = 'status' | 'who' | 'reviewer' | 'due' | 'start' | 'agent-start' | 'priority' | 'parent' | 'blocked' | 'dismiss' | 'changes'

/** One task on one page: what, who, when, what the agent is doing now, and everything that has happened. */
export function WorkDetailView({ item: live, items, context, userId, workspaceId = null, events, thread, step, result, onThread, onOpen, onPatch, onStatus, onComment, onBlocked, onSubtask, onDismiss, onChanges, onRestore, onMoveToWorkspace, onArchive, busy, error, editable = true }: {
  item: WorkItem
  userId: string
  workspaceId?: string | null
  /** The last thing the agent said about it. */
  result?: string
  onOpen: (taskId: string) => void
  /** Says why it is blocked. */
  onBlocked: (reason: string) => Promise<boolean>
  onSubtask: (title: string) => Promise<boolean>
  /** Turns an idea down, with a reason if there is one. Left out for someone who may not. */
  onDismiss?: (reason: string) => void
  /** Sends finished work back with what should change. */
  onChanges: (comment: string) => Promise<boolean>
  /** Set for an archived task this person may bring back. */
  onRestore?: () => void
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
  // What you just changed shows at once, until the live task has it or the change fails. Several can be on their way.
  const [changes, setChanges] = useState<{ id: number; patch: Partial<WorkItem>; at: number; saved: boolean }[]>([])
  const changeId = useRef(0)
  const pending = changes.filter((change) => !change.saved || change.at === live.updatedAt)
  const item: WorkItem = Object.assign({}, live, ...pending.map((change) => change.patch))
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
    setValidation(null)
    const id = ++changeId.current
    setChanges([...pending, { id, patch, at: live.updatedAt, saved: false }])
    const ok = await run()
    setChanges((all) => ok ? all.map((change) => (change.id === id ? { ...change, saved: true } : change)) : all.filter((change) => change.id !== id))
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
  const parent = item.parentId ? items.find((task) => task.id === item.parentId) : undefined
  const subtasks = sortByRank(items.filter((task) => task.parentId === item.id))
  const reviewer = context.people.find((entry) => entry.userId && entry.userId === item.reviewerUserId)
  // A named reviewer can answer even where they can't edit the task.
  const reviewing = item.status === 'review' && item.archivedAt === null && reviewerOf(item) === userId && (editable || item.reviewerUserId === userId)
  const why = item.blocked ? blockedReason(events) : null
  const execution = item.assignmentExecution
  const later = item.startAt !== null && item.startAt > now
  // An agent that has begun can't be told to start later.
  const startable = person?.type === 'agent' && !done && item.status !== 'proposed' && (!execution || execution.status === 'pending')
  const day = (date: string | null) => (date ? dueLabel(date, today) : 'No date')
  const footnote = thread && !thread.visible ? 'It is being done in the assigner’s thread.'
    : !thread && item.threadId ? 'Continues in the thread it came from.'
    : execution?.status === 'failed' ? 'The agent could not start. Choose it again to retry.'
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
            {onDismiss ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" disabled={busy} onPress={() => setSheet('dismiss')} style={({ pressed }) => ({ height: 44, marginVertical: -8, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
                <T style={{ color: theme.muted, fontSize: 15.5, fontFamily: 'GeistMedium' }}>Dismiss</T>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {reviewing ? (
          <View style={{ gap: 12, padding: 16, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
            <T style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{person ? `${person.displayName} finished this. Please check it.` : 'This is ready for you to check.'}</T>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><CardButton label={editable ? 'Ask for changes' : 'Send back'} disabled={busy} onPress={() => { if (editable) setSheet('changes'); else void onChanges('') }} dark={isDark} theme={theme} /></View>
              <View style={{ flex: 1 }}><CardButton primary label="Approve" disabled={busy} onPress={() => { void setStatus('done').then((ok) => { if (ok) { hapticNotify(); showToast({ text: 'Approved', icon: 'checkmark' }) } }) }} dark={isDark} theme={theme} /></View>
            </View>
          </View>
        ) : null}

        {onRestore ? (
          <View style={{ gap: 12, padding: 16, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
            <T style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>This task is archived. Restore it to change it.</T>
            <CardButton primary label="Restore" busy={busy} onPress={onRestore} dark={isDark} theme={theme} />
          </View>
        ) : null}

        {message ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, paddingHorizontal: 16 }}>{message}</T> : null}

        <Group>
          <GroupRow symbol="circle.lefthalf.filled" title="Status" value={WORK_STATUS_LABELS[item.status]} onPress={pick('status')} />
          <GroupRow picture={<View style={{ width: 20, alignItems: 'center' }}><WorkAvatar person={person} size={24} /></View>} title="Who" value={person?.displayName ?? 'Nobody yet'} onPress={pick('who')} />
          <GroupRow symbol="eye" title="Reviewer" value={reviewer?.displayName ?? 'No one'} onPress={pick('reviewer')} />
          <GroupRow symbol="calendar" title="Due" value={day(item.dueDate)} onPress={pick('due')} />
          <GroupRow symbol="play" title="Starts" value={day(item.startDate)} onPress={pick('start')} />
          <GroupRow symbol="flag" title="Priority" value={WORK_PRIORITY_LABELS[item.priority]} onPress={pick('priority')} />
          {startable && !item.startOnEmail ? (
            <GroupRow symbol="clock" title="Agent starts" value={later ? formatWorkStartAt(item.startAt!) : item.blockedBy.length ? 'When it can' : 'Right away'} onPress={pick('agent-start')} />
          ) : null}
          {startable && later && editable ? <GroupRow symbol="play.fill" title="Start now" chevron={false} onPress={() => void patch({ startAt: null })} /> : null}
          {item.startOnEmail ? (
            <GroupRow
              symbol="envelope"
              title="Starts with an email"
              detail={item.startOnEmail.arrived ? `Arrived from ${item.startOnEmail.arrived.sender || 'Gmail'}, starting now` : describeWorkEmailStart(item.startOnEmail)}
            />
          ) : null}
          {parent || (editable && !subtasks.length) ? <GroupRow symbol="arrow.turn.down.right" title="Part of" value={parent?.title ?? 'Nothing'} onPress={editable ? () => setSheet('parent') : parent ? () => onOpen(parent.id) : undefined} /> : null}
          {editable || item.blocked ? (
            <GroupRow
              symbol="exclamationmark.circle"
              title="Blocked"
              {...(editable ? { on: item.blocked, onToggle: (blocked: boolean) => { void patch({ blocked }); if (blocked) setSheet('blocked') } } : { value: 'Yes' })}
            />
          ) : null}
          {item.blocked && (why || editable) ? <GroupRow title={why ?? 'Say what is in the way'} chevron={false} onPress={editable ? () => setSheet('blocked') : undefined} /> : null}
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
            {thread.state === 'finished' && result ? <GroupRow title="Result" detail={result} chevron={false} onPress={() => onThread(thread.conversationId)} /> : null}
          </Group>
        ) : footnote ? <Hint>{footnote}</Hint> : null}

        <DoneWhen items={item.doneWhen} editable={editable} onChange={(doneWhen) => patch({ doneWhen })} />
        <Subtasks items={subtasks} people={context.people} editable={editable} onOpen={onOpen} onAdd={onSubtask} />
        <Related items={item.context} workspaceId={workspaceId} editable={editable} onChange={(related) => patch({ context: related })} />
        <WaitsOn item={item} items={items} editable={editable} onOpen={onOpen} onChange={(blockedBy) => patch({ blockedBy })} />

          <Group label="Activity" inset={16}>
            {events?.map((event) => {
              const who = actorName(event, activityPeople)
              const comment = commentBody(event)
              const at = agoLabel(event.createdAt, now)
              return <EventRow key={event.id} text={comment ?? `${who} ${describeEvent(event, activityPeople) ?? 'updated this'}`} detail={comment === null ? at : `${who} · ${at}`} />
            })}
            {events && !events.length ? <EventRow text="Nothing yet" /> : null}
            {events ? null : <View style={{ padding: 16 }}><SkeletonRows rows={2} /></View>}
            {editable ? <AddField label="Add a comment" maxLength={WORK_LIMITS.comment} multiline busy={busy} onAdd={onComment} /> : null}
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
      <ReviewerSheet
        visible={sheet === 'reviewer'}
        people={availableWorkPeople(context.people, item.scope, context.principalId)}
        value={item.reviewerUserId}
        onChoose={(reviewerUserId) => void patch({ reviewerUserId })}
        onClose={() => setSheet(null)}
      />
      <StartSheet visible={sheet === 'agent-start'} value={later ? item.startAt : null} onChoose={(startAt) => void patch({ startAt })} onClose={() => setSheet(null)} />
      <ParentSheet visible={sheet === 'parent'} choices={sheet === 'parent' ? eligibleParents(item, items) : []} value={item.parentId} onChoose={(parentId) => void patch({ parentId })} onClose={() => setSheet(null)} />
      <WordsSheet visible={sheet === 'blocked'} title="What is in the way?" hint="Everyone on this task can see it." placeholder="Waiting for the receipt" action="Save" value={why ?? ''} onSend={(reason) => void onBlocked(reason)} onClose={() => setSheet(null)} />
      <DismissSheet visible={sheet === 'dismiss'} onDismiss={(reason) => onDismiss?.(reason)} onClose={() => setSheet(null)} />
      <WordsSheet visible={sheet === 'changes'} title="Ask for changes" placeholder="What should change?" action="Send back" maxLength={4_900} onSend={(comment) => void onChanges(comment)} onClose={() => setSheet(null)} />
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
