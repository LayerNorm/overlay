import React, { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native'
import { Stack } from 'expo-router'
import {
  Button,
  HStack,
  Host,
  Image as SwiftSymbol,
  LabeledContent,
  Spacer,
  Text as SwiftText,
  TextField,
  VStack,
  type TextFieldRef,
} from '@expo/ui/swift-ui'
import { AppForm, RowArrow, Section } from '../ui/AppForm'
import { HostedView } from '../ui/HostedView'
import {
  disabled as swiftDisabled,
  font as swiftFont,
  foregroundStyle,
  frame as swiftFrame,
  lineLimit,
  scrollDismissesKeyboard,
  submitLabel,
} from '@expo/ui/swift-ui/modifiers'
import { ProposalSlider } from './ProposalSlider'
import { FormSkeletonRow } from '../ui/FormSkeleton'
import Svg, { Circle, Path } from 'react-native-svg'
import {
  Plus,
} from 'lucide-react-native'
import type {
  MoveWorkItemRequest,
  UpdateWorkItemRequest,
  WorkContext,
  WorkEvent,
  WorkItem,
  WorkPerson,
  WorkStatus,
} from '@overlay/app-core'
import type { Theme } from '../../constants/theme'
import type { WorkThread } from '../../services/workService'
import {
  actorName,
  availableWorkPeople,
  commentBody,
  dependencyChoices,
  describeEvent,
  filterMobileWork,
  formatAgo,
  formatWorkDate,
  groupByStatus,
  indexPeople,
  toggleDependency,
  toWorkDate,
  WORK_STATUS_LABELS,
  type MobileWorkFilter,
} from '../../lib/work'
import { columnsByStatus, sortByRank } from '../../../../src/shared/work/query'
import { hapticImpact } from '../../lib/haptics'
import { IconButton, T } from '../shell/primitives'
import { AgentAvatar } from '../shell/AgentAvatar'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { WorkTimeline } from './WorkTimeline'
import { useTheme } from '../../hooks/useTheme'
import { validateWorkDates } from '../../../../src/shared/work/status'
import { describeWorkEmailStart } from '../../../../src/shared/work/dates'
import {
  secondary,
  WorkAssigneePicker,
  WorkDateRows,
  WorkDependsOnMenu,
  WorkTaskMenu,
  WorkPriorityPicker,
  WorkStatusPicker,
} from './WorkForms'


function useWorkClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function WorkStatusIcon({ status, theme, size = 17 }: { status: WorkStatus; theme: Theme; size?: number }) {
  const color =
    status === 'proposed'
      ? '#5b9bc8'
      : status === 'review'
      ? '#a68abf'
      : status === 'progress'
        ? '#bc944c'
        : status === 'done'
          ? '#6b9476'
          : theme.muted
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Circle
        cx={8}
        cy={8}
        r={status === 'done' ? 7 : 6}
        fill={status === 'done' ? color : 'none'}
        stroke={color}
        strokeWidth={1.5}
        strokeDasharray={status === 'backlog' || status === 'proposed' ? '2.2 2.2' : undefined}
      />
      {status === 'proposed' ? <Circle cx={8} cy={8} r={2} fill={color} /> : null}
      {status === 'progress' ? <Path d="M8 4a4 4 0 0 1 0 8Z" fill={color} /> : null}
      {status === 'review' ? <Circle cx={8} cy={8} r={4} fill={color} /> : null}
      {status === 'done' ? (
        <Path
          d="m5 8.2 2 2 4-4.2"
          fill="none"
          stroke={theme.background}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  )
}

export function WorkAvatar({
  person,
  theme,
  dark,
  size = 24,
}: {
  person?: WorkPerson | null
  theme: Theme
  dark: boolean
  size?: number
}) {
  if (person?.type === 'agent')
    return (
      <AgentAvatar
        agent={{ ...person, name: person.displayName }}
        dark={dark}
        foreground={theme.foreground}
        size={size}
      />
    )
  return (
    <View
      accessibilityLabel={person?.displayName ?? 'Unassigned'}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        // Unassigned is a dashed circle, as on web.
        ...(person
          ? { backgroundColor: theme.surfaceSubtle }
          : { borderWidth: 1, borderStyle: 'dashed' as const, borderColor: theme.muted }),
      }}
    >
      <T style={{ color: theme.muted, fontSize: size * 0.375 }}>
        {person
          ? person.displayName
              .trim()
              .split(/\s+/)
              .map((part) => part[0])
              .slice(0, 2)
              .join('')
          : ''}
      </T>
    </View>
  )
}

function Tabs({
  values,
  value,
  onChange,
}: {
  values: string[]
  value: string
  onChange: (value: string) => void
  theme?: Theme
}) {
  return <NativeSegmented value={value} onChange={onChange} options={values.map((label) => ({ label, value: label }))} />
}

export const workLayouts = ['List', 'Board', 'Timeline'] as const
export type WorkLayout = (typeof workLayouts)[number]

export function WorkListView({
  items,
  context,
  userId,
  theme,
  dark,
  onOpen,
  onCreate,
  canEdit,
  onMove,
  onSchedule,
  canCreate = true,
  filter: initialFilter = 'needs-you',
  layout: nativeLayout,
}: {
  items: WorkItem[]
  context: WorkContext
  userId: string
  theme: Theme
  dark: boolean
  onOpen: (id: string) => void
  onCreate: () => void
  canEdit: (item: WorkItem) => boolean
  /** Resolves false when the move failed (the screen has already said so). */
  onMove: (item: WorkItem, move: Omit<MoveWorkItemRequest, 'id'>) => Promise<boolean>
  onSchedule: (item: WorkItem) => void
  canCreate?: boolean
  filter?: MobileWorkFilter
  /** Set when the screen owns the native navigation bar (title, create, layout menu). */
  layout?: WorkLayout
}) {
  const { width } = useWindowDimensions()
  const [filter, setFilter] = useState<MobileWorkFilter>(initialFilter)
  const [inlineLayout, setLayout] = useState<WorkLayout>('List')
  const layout = nativeLayout ?? inlineLayout
  const labels: Record<MobileWorkFilter, string> = {
    'needs-you': 'Needs you',
    all: 'Everything',
  }
  // A moved task shows its new status at once; the override lasts until the
  // live query returns a newer version of the task, or the move fails.
  const [pending, setPending] = useState<Record<string, { status: WorkStatus; updatedAt: number }>>({})
  const shown = items.map((item) => {
    const override = pending[item.id]
    return override && override.updatedAt === item.updatedAt ? { ...item, status: override.status } : item
  })
  const move = (item: WorkItem, change: Omit<MoveWorkItemRequest, 'id'>) => {
    const status = change.status ?? item.status
    setPending((current) => ({ ...current, [item.id]: { status, updatedAt: item.updatedAt } }))
    void onMove(item, change).then((ok) => {
      if (!ok)
        setPending((current) => {
          const next = { ...current }
          delete next[item.id]
          return next
        })
    })
  }
  const visibleItems = filterMobileWork(shown, filter, { userId, principalId: context.principalId })
  const groups = layout === 'Board' ? columnsByStatus(visibleItems) : groupByStatus(visibleItems)
  const people = new Map(context.people.map((person) => [person.principalId, person]))
  const today = toWorkDate(new Date(useWorkClock()))
  // Tapping a task's status circle completes it (or reopens a done task to
  // Todo), placing it at the end of that column, like Reminders.
  const complete = (item: WorkItem) => {
    const status: WorkStatus = item.status === 'done' ? 'todo' : 'done'
    const column = sortByRank(shown.filter((task) => task.id !== item.id && task.status === status))
    move(item, { status, afterId: column.at(-1)?.id ?? null, beforeId: null })
  }
  const statusGroups =
    layout === 'Timeline'
      ? null
      : groups.map((group) => (
          <View
            key={group.status}
            style={
              layout === 'Board'
                ? {
                    width: 256,
                    borderWidth: 1,
                    borderColor: theme.border,
                    borderRadius: 10,
                    backgroundColor: theme.surfaceMuted,
                    paddingBottom: 8,
                  }
                : undefined
            }
          >
            <T
              style={{
                paddingHorizontal: 18,
                paddingTop: 20,
                paddingBottom: 6,
                fontSize: layout === 'Board' ? 12 : 14,
                fontFamily: 'GeistMedium',
                color: theme.muted,
              }}
            >
              {group.status === 'review' ? 'Ready for review' : WORK_STATUS_LABELS[group.status]} ·{' '}
              {group.items.length}
            </T>
            {group.items.map((item) => {
              const card = (
              <View
                key={item.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'stretch',
                  ...(layout === 'Board'
                    ? {
                        backgroundColor: theme.surfaceSubtle,
                        borderRadius: 8,
                        marginHorizontal: 8,
                        marginBottom: 6,
                      }
                    : {}),
                }}
              >
                {/* The status circle is its own target, beside the row rather
                    than inside it, so tapping it completes the task instead of
                    opening it. */}
                {canEdit(item) ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: item.status === 'done' }}
                    accessibilityLabel={item.status === 'done' ? 'Reopen task' : 'Mark task done'}
                    onPress={() => {
                      hapticImpact()
                      complete(item)
                    }}
                    style={{ justifyContent: 'center', paddingLeft: layout === 'Board' ? 10 : 18, paddingRight: 12 }}
                  >
                    <WorkStatusIcon status={item.status} theme={theme} size={layout === 'Board' ? 17 : 24} />
                  </Pressable>
                ) : (
                  <View style={{ justifyContent: 'center', paddingLeft: layout === 'Board' ? 10 : 18, paddingRight: 12 }}>
                    <WorkStatusIcon status={item.status} theme={theme} size={layout === 'Board' ? 17 : 24} />
                  </View>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={item.title}
                  onPress={() => onOpen(item.id)}
                  // Holding the row opens the system menu; without this, letting go would also open the task.
                  onLongPress={() => {}}
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    gap: 12,
                    paddingRight: layout === 'Board' ? 10 : 18,
                    paddingVertical: layout === 'Board' ? 14 : 12,
                    minHeight: layout === 'Board' ? undefined : 60,
                    alignItems: 'center',
                    backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
                  })}
                >
                  <View style={{ flex: 1 }}>
                    <T
                      numberOfLines={1}
                      style={{
                        color: item.status === 'done' ? theme.muted : theme.foreground,
                        ...(layout === 'Board' ? { fontSize: 14 } : { fontSize: 17, lineHeight: 23 }),
                        textDecorationLine: item.status === 'done' ? 'line-through' : 'none',
                      }}
                    >
                      {item.title}
                    </T>
                    {item.dueDate || item.blocked ? (
                      <T style={{ color: theme.muted, ...(layout === 'Board' ? { fontSize: 11, marginTop: 5 } : { fontSize: 14, lineHeight: 19, marginTop: 2 }) }}>
                        {item.blocked
                          ? 'Blocked'
                          : item.dueDate === today
                            ? 'Today'
                            : formatWorkDate(item.dueDate!, today)}
                      </T>
                    ) : null}
                  </View>
                  <WorkAvatar
                    person={people.get(item.assigneePrincipalId ?? '')}
                    theme={theme}
                    dark={dark}
                    size={layout === 'Board' ? 24 : 32}
                  />
                </Pressable>
              </View>
              )
              return canEdit(item) ? (
                <WorkTaskMenu
                  key={item.id}
                  item={item}
                  items={shown}
                  width={layout === 'Board' ? 254 : width}
                  swipe={layout !== 'Board'}
                  onMove={(change) => move(item, change)}
                  onSchedule={() => onSchedule(item)}
                >
                  {card}
                </WorkTaskMenu>
              ) : card
            })}
          </View>
        ))
  // With nothing to list there is nothing to scroll, so the empty page is a
  // plain view below the (solid) navigation bar. Inside an automatically inset
  // ScrollView, a sheet presented over Work (the account sheet) could leave the
  // native top inset at the sheet's height, stranding the filter mid-screen
  // and the empty-state creature behind the tab bar.
  const empty = nativeLayout && layout !== 'Timeline' && !visibleItems.length
  const Container = empty ? View : ScrollView
  const containerProps = empty
    ? { style: { flex: 1 } }
    : { contentInsetAdjustmentBehavior: 'automatic' as const, contentContainerStyle: { flexGrow: 1, paddingBottom: 24 } }
  return (
    <Container {...containerProps}>
      {nativeLayout ? (
        <View style={{ paddingTop: 4, paddingBottom: 4, paddingHorizontal: 16 }}>
          <NativeSegmented
            value={filter}
            onChange={setFilter}
            options={[
              { label: 'Needs you', value: 'needs-you' },
              { label: 'Everything', value: 'all' },
            ]}
          />
        </View>
      ) : (
      <View style={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 8 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 22,
          }}
        >
          <T style={{ fontSize: 24, fontWeight: '500', color: theme.foreground }}>Work</T>
          {canCreate ? (
            <IconButton icon={Plus} label="New task" onPress={onCreate} theme={theme} />
          ) : null}
        </View>
        <Tabs
          values={[...workLayouts]}
          value={layout}
          onChange={(label) => setLayout(workLayouts.find((entry) => entry === label) ?? 'List')}
          theme={theme}
        />
        <Tabs
          values={Object.values(labels)}
          value={labels[filter]}
          onChange={(label) =>
            setFilter((Object.keys(labels) as MobileWorkFilter[]).find((key) => labels[key] === label)!)
          }
          theme={theme}
        />
      </View>
      )}
      {layout === 'Board' ? (
        <ScrollView
          horizontal
          contentContainerStyle={{ paddingHorizontal: 16, gap: 10, alignItems: 'flex-start' }}
        >
          {statusGroups}
        </ScrollView>
      ) : layout === 'Timeline' ? (
        <WorkTimeline
          items={visibleItems}
          today={today}
          theme={theme}
          onOpen={onOpen}
          canEdit={canEdit}
          onSchedule={onSchedule}
        />
      ) : (
        statusGroups
      )}
      {layout !== 'Timeline' && !visibleItems.length ? (
        <CreatureEmpty
          title={filter === 'needs-you' ? 'Nothing needs you' : 'No tasks yet'}
          detail={
            filter === 'needs-you'
              ? 'Your open tasks, and anything an agent needs you to decide or review, show up here.'
              : 'Hand a task to an agent and track it here.'
          }
          action={canCreate ? 'New task' : undefined}
          onAction={onCreate}
        />
      ) : null}
      {items.length >= 2000 ? (
        <T style={{ padding: 18, color: theme.muted, fontSize: 12 }}>
          Showing the first 2,000 tasks in this scope.
        </T>
      ) : null}
    </Container>
  )
}

/**
 * A title or description being edited in place. It focuses itself (autoFocus
 * is unreliable for a row just inserted into a Form) and commits its own text
 * when it loses focus or on Done.
 */
function InlineEditor({
  initial,
  title,
  field,
  onCommit,
}: {
  initial: string
  title: boolean
  field: React.RefObject<TextFieldRef | null>
  onCommit: (value: string) => void
}) {
  const value = useRef(initial)
  useEffect(() => {
    const timer = setTimeout(() => void field.current?.focus(), 80)
    return () => clearTimeout(timer)
  }, [field])
  const done = () => onCommit(value.current)
  return (
    <TextField
      ref={field}
      placeholder={title ? 'Title' : 'Describe what a good result looks like.'}
      defaultValue={initial}
      // A one-line title ends editing on Return, which commits via focus loss.
      axis={title ? 'horizontal' : 'vertical'}
      onValueChange={(next) => { value.current = next }}
      onFocusChange={(focused) => { if (!focused) done() }}
      modifiers={title ? [swiftFont({ size: 22, weight: 'semibold' }), submitLabel('done')] : [lineLimit({ min: 3, max: 14 })]}
    />
  )
}

export function WorkDetailView({
  item,
  items,
  context,
  events,
  thread,
  onThread,
  onPatch,
  onStatus,
  onComment,
  onMoveToWorkspace,
  onArchive,
  busy,
  error,
  editable = true,
}: {
  item: WorkItem
  items: WorkItem[]
  context: WorkContext
  events?: WorkEvent[]
  thread?: WorkThread
  theme?: Theme
  dark?: boolean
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
  const [editing, setEditing] = useState<'title' | 'description' | null>(null)
  const [comment, setComment] = useState('')
  const [validation, setValidation] = useState<string | null>(null)
  const commentField = useRef<TextFieldRef>(null)
  const editorField = useRef<TextFieldRef>(null)
  const now = useWorkClock()
  const people = indexPeople(context.people)
  const activityPeople = { ...people, viewerPrincipalId: context.principalId }
  const locked = !editable || busy
  const message = validation ?? error
  function start(field: 'title' | 'description') {
    if (locked) return
    setValidation(null)
    setEditing(field)
  }
  // Each field commits its own draft, so tapping from one field into the
  // other can't save one field's text into the other.
  function commit(field: 'title' | 'description', value: string) {
    setEditing((current) => (current === field ? null : current))
    if (field === 'title') {
      const title = value.trim()
      if (!title) return setValidation('Give the task a title.')
      if (title !== item.title) void onPatch({ title })
    } else if (value !== (item.description ?? '')) {
      void onPatch({ description: value || null })
    }
  }
  const editableField = (field: 'title' | 'description') =>
    editing === field ? (
      <InlineEditor
        key={field}
        initial={field === 'title' ? item.title : (item.description ?? '')}
        title={field === 'title'}
        field={editorField}
        onCommit={(value) => commit(field, value)}
      />
    ) : field === 'title' ? (
      <Button onPress={() => start('title')}>
        <SwiftText modifiers={[swiftFont({ size: 22, weight: 'semibold' }), foregroundStyle(theme.foreground as string)]}>{item.title}</SwiftText>
      </Button>
    ) : (
      <Button onPress={() => start('description')}>
        <SwiftText markdownEnabled modifiers={item.description ? [foregroundStyle(theme.foreground as string)] : [secondary]}>
          {item.description || (editable ? 'Describe what a good result looks like.' : 'No description.')}
        </SwiftText>
      </Button>
    )
  const blockedTitles = item.blockedBy.map((id) => items.find((task) => task.id === id)?.title ?? 'Another task')
  const proposal = editable && item.status === 'proposed' && !item.archivedAt
  return (
    <>
      {/* iOS 26 pops a screen on a rightward drag anywhere in it, which took
          the slide-to-approve drag. While the slider shows, only the edge
          swipe goes back; undefined restores the system default. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: proposal ? false : undefined }} />
      {editing ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="checkmark"
            variant="prominent"
            tintColor={theme.foreground as string}
            accessibilityLabel="Done"
            onPress={() => void editorField.current?.blur()}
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
      <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
        <AppForm modifiers={[scrollDismissesKeyboard('interactively')]}>
          <Section>
            {editableField('title')}
            {editableField('description')}
            {proposal ? (
              <VStack spacing={12}>
                {item.proposal?.reason ? <SwiftText modifiers={[secondary]}>{item.proposal.reason}</SwiftText> : null}
                <HStack modifiers={[swiftFrame({ height: 52 })]}>
                  <HostedView fill>
                    <ProposalSlider
                      key={item.id}
                      disabled={locked || editing !== null}
                      onApprove={() => onPatch({ status: 'todo' })}
                    />
                  </HostedView>
                </HStack>
              </VStack>
            ) : null}
          </Section>
          <Section footer={message ? <SwiftText>{message}</SwiftText> : undefined}>
            {editable ? (
              <>
                <WorkStatusPicker value={item.status} onChange={(status) => { if (!busy) void onStatus(status) }} />
                <WorkAssigneePicker
                  people={availableWorkPeople(context.people, item.scope, context.principalId)}
                  value={item.assigneePrincipalId ?? ''}
                  onChange={(id) => { if (!busy) void onPatch({ assigneePrincipalId: id || null }) }}
                />
                <WorkPriorityPicker value={item.priority} onChange={(priority) => { if (!busy) void onPatch({ priority }) }} />
                <WorkDateRows
                  start={item.startDate ?? null}
                  due={item.dueDate ?? null}
                  onChange={(dates) => {
                    const invalid = validateWorkDates(dates.startDate, dates.dueDate)
                    setValidation(invalid)
                    if (!invalid && !busy) void onPatch(dates)
                  }}
                />
                <WorkDependsOnMenu
                  choices={dependencyChoices(items, item.id)}
                  selected={item.blockedBy}
                  onToggle={(id) => {
                    const next = toggleDependency(item.blockedBy, id)
                    if (!next) return setValidation('A task can depend on up to 50 others.')
                    setValidation(null)
                    if (!busy) void onPatch({ blockedBy: next })
                  }}
                />
              </>
            ) : (
              <>
                <LabeledContent label="Status"><SwiftText>{WORK_STATUS_LABELS[item.status]}</SwiftText></LabeledContent>
                <LabeledContent label="Assignee">
                  <SwiftText>{people.byPrincipal.get(item.assigneePrincipalId ?? '')?.displayName ?? 'Unassigned'}</SwiftText>
                </LabeledContent>
                <LabeledContent label="Starts">
                  <SwiftText>{item.startDate ? formatWorkDate(item.startDate, toWorkDate(new Date(now))) : 'No date'}</SwiftText>
                </LabeledContent>
                <LabeledContent label="Due">
                  <SwiftText>{item.dueDate ? formatWorkDate(item.dueDate, toWorkDate(new Date(now))) : 'No date'}</SwiftText>
                </LabeledContent>
                <LabeledContent label="Depends on"><SwiftText>{blockedTitles.join(', ') || 'Nothing'}</SwiftText></LabeledContent>
              </>
            )}
            {item.startOnEmail ? (
              <LabeledContent label="Email">
                <SwiftText>
                  {item.startOnEmail.arrived
                    ? `Arrived from ${item.startOnEmail.arrived.sender || 'Gmail'}, starting now`
                    : describeWorkEmailStart(item.startOnEmail)}
                </SwiftText>
              </LabeledContent>
            ) : null}
          </Section>
          {(editable && item.status !== 'done') || thread?.visible ? (
            <Section
              footer={
                thread && !thread.visible ? <SwiftText>In the assigner’s thread.</SwiftText>
                : !thread && item.threadId ? <SwiftText>Continues in the thread it came from.</SwiftText>
                : item.assignmentExecution?.status === 'failed' ? <SwiftText>Agent assignment failed. Reassign to try again.</SwiftText>
                : undefined
              }
            >
              {editable && item.status !== 'done' ? (
                <Button onPress={() => { if (!busy) void onStatus('done') }}>
                  <HStack spacing={12}>
                    <SwiftSymbol systemName="checkmark.circle" size={17} modifiers={[swiftFrame({ width: 26 })]} />
                    <SwiftText>Mark done</SwiftText>
                    <Spacer />
                  </HStack>
                </Button>
              ) : null}
              {thread?.visible ? (
                <Button onPress={() => onThread(thread.conversationId)}>
                  <HStack spacing={12}>
                    <SwiftSymbol systemName="bubble.left.and.bubble.right" size={17} modifiers={[swiftFrame({ width: 26 })]} />
                    <SwiftText>View thread</SwiftText>
                    <Spacer />
                    <RowArrow />
                  </HStack>
                </Button>
              ) : null}
            </Section>
          ) : null}
          <Section title="Activity">
            {events === undefined ? (
              <FormSkeletonRow label />
            ) : !events.length ? (
              <SwiftText modifiers={[secondary]}>No activity yet.</SwiftText>
            ) : (
              events.map((event) => (
                <VStack key={event.id} alignment="leading" spacing={3}>
                  <SwiftText>
                    {commentBody(event) ??
                      `${actorName(event, activityPeople)} ${describeEvent(event, activityPeople) ?? 'updated this'}.`}
                  </SwiftText>
                  <SwiftText modifiers={[secondary, swiftFont({ size: 13 })]}>{formatAgo(event.createdAt, now)}</SwiftText>
                </VStack>
              ))
            )}
          </Section>
          {editable ? (
            <Section>
              <HStack spacing={10}>
                <TextField
                  ref={commentField}
                  placeholder="Add a comment"
                  axis="vertical"
                  onValueChange={setComment}
                  modifiers={[lineLimit({ min: 1, max: 6 })]}
                />
                <Button
                  onPress={() => {
                    const body = comment.trim()
                    if (!body || busy) return
                    void onComment(body).then((ok) => {
                      if (!ok) return
                      setComment('')
                      void commentField.current?.setText('')
                    })
                  }}
                  modifiers={[swiftDisabled(!comment.trim() || busy)]}
                >
                  <SwiftSymbol systemName="arrow.up.circle.fill" size={26} />
                </Button>
              </HStack>
            </Section>
          ) : null}
        </AppForm>
      </Host>
    </>
  )
}
