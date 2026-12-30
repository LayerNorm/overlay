import React, { useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import type { AssignmentExecution } from '../../../../src/shared/work/assignment-execution'
import { rankForDrop } from '../../../../src/shared/work/placement'
import type { MoveWorkItemRequest, WorkContext, WorkItem, WorkStatus } from '@overlay/app-core'
import { columnsByStatus } from '../../../../src/shared/work/query'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticNotify, hapticSelect } from '../../lib/haptics'
import { createStore } from '../../lib/store'
import {
  addDays, dueOn, filterMobileWork, groupByStatus, placeBack, placeInStatus, splitNeedsYou, toWorkDate, WORK_STATUS_LABELS, type MobileWorkFilter,
} from '../../lib/work'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { showToast } from '../motion/Toast'
import { APPEAR, LEAVE } from '../motion/transitions'
import { useListGlide } from '../../hooks/useListGlide'
import { NativeSegmented } from '../navigation/NativeSegmented'
import type { AgentAvatarIdentity } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { ApprovalAsk, ProposalCard, QuestionCard, ReviewCard, type Ask } from './NeedsYouCards'
import { AssignmentRow } from './Assignments'
import { TaskRow, taskMenu, type TaskActions } from './TaskRow'
import type { WorkLayout } from '../../hooks/useWorkLayout'
import { WorkBoard } from './WorkBoard'
import { useWorkClock } from './WorkParts'
import { WorkTimeline } from './WorkTimeline'

/** The space under the last row. */
const END = 24

type Dates = { startDate: string | null; dueDate: string | null }
type Change = Partial<Pick<WorkItem, 'status' | 'rank' | 'startDate' | 'dueDate'>> & { gone?: boolean }

/** How long a finished task stays where it was, so you see it tick before it goes. */
const SETTLE_MS = 620

/** Each answers false when it did not work (the screen has already said so). */
export type WorkListActions = {
  onMove: (item: WorkItem, move: Omit<MoveWorkItemRequest, 'id'>) => Promise<boolean>
  onDates: (item: WorkItem, dates: Dates) => Promise<boolean>
  /** With a reason when an agent's idea is turned down. */
  onArchive: (item: WorkItem, reason?: string) => Promise<boolean>
  onRestore: (item: WorkItem) => Promise<boolean>
}
/** These throw, so the card they were answered on can say why. */
export type WorkAnswers = {
  onAnswer: (ask: Extract<Ask, { kind: 'question' }>, text: string) => Promise<unknown>
  onDecide: (ask: Extract<Ask, { kind: 'approval' }>, approved: boolean) => Promise<unknown>
  onApproveProposal: (item: WorkItem) => Promise<unknown>
  onChanges: (item: WorkItem, comment: string) => Promise<unknown>
}

type Entry =
  | { kind: 'label'; key: string; text: string }
  | { kind: 'group'; key: string; text: string; count: number; open: boolean }
  | { kind: 'run'; key: string; run: AssignmentExecution }
  | { kind: 'more'; key: string }
  | { kind: 'note'; key: string }
  | { kind: 'ask'; key: string; ask: Ask }
  | { kind: 'proposal' | 'review' | 'task'; key: string; item: WorkItem }

/** Groups shut in Everything. They stay shut while the app is open. */
const shutGroups = createStore<ReadonlySet<string>>(new Set())

const askKey = (ask: Ask) => `${ask.kind}:${ask.id}:${ask.token}`
const groupLabel = (status: WorkStatus) => status === 'review' ? 'Ready for review' : WORK_STATUS_LABELS[status]

export function WorkListView({ items, context, userId, asks, asksError, onRetryAsks, agentOf, layout, filter, onFilter, runs, moreRuns, onOpenRun, canEdit, canArchive, onOpen, onOpenThread, onCreate, onSchedule, actions, answers }: {
  items: WorkItem[]
  context: WorkContext
  userId: string
  /** Questions and approvals an agent is waiting on. */
  asks: readonly Ask[]
  asksError?: boolean
  onRetryAsks?: () => void
  agentOf: (ask: Ask) => AgentAvatarIdentity
  layout: WorkLayout
  filter: MobileWorkFilter
  onFilter: (filter: MobileWorkFilter) => void
  /** Work agents handed to each other. It is only shown in the list. */
  runs?: readonly AssignmentExecution[]
  /** Set while there are older ones. */
  moreRuns?: (() => void) | null
  onOpenRun?: (id: string) => void
  canEdit: (item: WorkItem) => boolean
  canArchive: (item: WorkItem) => boolean
  onOpen: (id: string) => void
  onOpenThread: (ask: Ask) => void
  onCreate: () => void
  onSchedule: (item: WorkItem) => void
  actions: WorkListActions
  answers: WorkAnswers
}) {
  const glide = useListGlide(true)
  const { theme } = useTheme()
  const viewer = { userId, principalId: context.principalId }
  const people = new Map(context.people.map((person) => [person.principalId, person]))
  const today = toWorkDate(new Date(useWorkClock()))
  const shut = shutGroups.use()

  // A change shows at once. It is dropped when the server has answered: by then the live list already has it.
  const [changes, setChanges] = useState<Record<string, { change: Change; turn: number }>>({})
  // Finished tasks that still stand where they were.
  const [resting, setResting] = useState<Record<string, WorkItem>>({})
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set())
  const turn = useRef(0)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const waiting = timers.current
    return () => waiting.forEach(clearTimeout)
  }, [])

  const apply = async (id: string, change: Change, save: () => Promise<boolean>, keep = false) => {
    const mine = ++turn.current
    setChanges((all) => ({ ...all, [id]: { change: { ...all[id]?.change, ...change }, turn: mine } }))
    const ok = await save()
    if (!ok || !keep) setChanges((all) => {
      if (all[id]?.turn !== mine) return all
      const { [id]: _, ...rest } = all
      return rest
    })
    return ok
  }
  // Gone for good: if it is brought back elsewhere, it shows again.
  const left = Object.keys(changes).filter((id) => changes[id]!.change.gone && !items.some((item) => item.id === id))
  if (left.length) setChanges(Object.fromEntries(Object.entries(changes).filter(([id]) => !left.includes(id))))
  const shown = items.flatMap((item) => {
    const change = changes[item.id]?.change
    if (change?.gone) return []
    return [change ? { ...item, ...change } : item]
  })
  const current = new Map(shown.map((item) => [item.id, item]))
  const placed = shown.map((item) => resting[item.id] ?? item)

  const place = (item: WorkItem, status: WorkStatus, edge: 'top' | 'end') => {
    const { move, rank } = placeInStatus(shown, item, status, edge)
    return apply(item.id, { status, rank }, () => actions.onMove(item, move))
  }
  const toggle = (item: WorkItem) => {
    const finishing = item.status !== 'done'
    const back = placeBack(shown, item)
    if (finishing) hapticNotify()
    else hapticImpact()
    setResting((all) => ({ ...all, [item.id]: all[item.id] ?? item }))
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      setResting(({ [item.id]: _, ...rest }) => rest)
    }, SETTLE_MS)
    timers.current.add(timer)
    void place(item, finishing ? 'done' : 'todo', 'end').then((ok) => {
      if (ok && finishing) showToast({
        text: 'Done', icon: 'checkmark',
        undo: () => void apply(item.id, { status: item.status, rank: item.rank }, () => actions.onMove(item, back)),
      })
    })
  }
  const setDates = (item: WorkItem, dates: Dates) => apply(item.id, dates, () => actions.onDates(item, dates))
  const tomorrow = (item: WorkItem) => {
    void setDates(item, dueOn(item, addDays(today, 1))).then((ok) => {
      if (ok) showToast({ text: 'Moved to tomorrow', icon: 'calendar', undo: () => void setDates(item, { startDate: item.startDate, dueDate: item.dueDate }) })
    })
  }
  const reschedule = (item: WorkItem, dates: Dates) => {
    void setDates(item, dates).then((ok) => {
      if (ok) showToast({ text: 'Dates changed', icon: 'calendar', undo: () => void setDates(item, { startDate: item.startDate, dueDate: item.dueDate }) })
    })
  }
  const drop = (item: WorkItem, to: { status: WorkStatus; afterId: string | null; beforeId: string | null }) => {
    const back = placeBack(shown, item)
    const rank = rankForDrop(shown, { id: item.id, ...to })
    void apply(item.id, { status: to.status, rank }, () => actions.onMove(item, to)).then((ok) => {
      if (ok && to.status !== item.status) showToast({
        text: `Moved to ${WORK_STATUS_LABELS[to.status]}`, icon: 'checkmark',
        // An approved idea can't go back to being one.
        undo: item.status === 'proposed' ? undefined : () => void apply(item.id, { status: item.status, rank: item.rank }, () => actions.onMove(item, back)),
      })
    })
  }
  const archive = (item: WorkItem, reason?: string) => {
    void apply(item.id, { gone: true }, () => actions.onArchive(item, reason), true).then((ok) => {
      if (ok) showToast({ text: reason === undefined ? 'Archived' : 'Dismissed', icon: 'archivebox', undo: () => void apply(item.id, { gone: false }, () => actions.onRestore(item)) })
    })
  }
  const approveReview = (item: WorkItem) => {
    const back = placeBack(shown, item)
    hapticNotify()
    void place(item, 'done', 'end').then((ok) => {
      if (ok) showToast({
        text: 'Approved', icon: 'checkmark',
        // Someone who only reviews may finish it, but not open it again.
        undo: canEdit(item) ? () => void apply(item.id, { status: item.status, rank: item.rank }, () => actions.onMove(item, back)) : undefined,
      })
    })
  }
  const settle = (ask: Ask, text: string) => {
    setSettled((all) => new Set(all).add(askKey(ask)))
    showToast({ text, icon: 'checkmark' })
  }
  const taskActions = (item: WorkItem): TaskActions => ({
    onOpen: () => onOpen(item.id),
    onToggle: () => toggle(item),
    onTomorrow: () => tomorrow(item),
    onSchedule: () => onSchedule(item),
    onStatus: (status) => void place(item, status, 'end'),
    onEdge: (edge) => void place(item, item.status, edge),
    onArchive: canArchive(item) ? () => archive(item) : undefined,
  })
  const row = (item: WorkItem, compact = false) => {
    const now = current.get(item.id) ?? item
    return (
      <TaskRow
        item={now}
        before={resting[item.id]?.status}
        person={people.get(now.assigneePrincipalId ?? '')}
        today={today}
        editable={canEdit(now)}
        compact={compact}
        actions={taskActions(now)}
      />
    )
  }

  const { proposals, reviews, yours } = splitNeedsYou(placed, viewer)
  // An idea you may not change is a row, not something to answer.
  const ideas = proposals.filter(canEdit)
  const open = asks.filter((ask) => !settled.has(askKey(ask)))
  const own = [...proposals.filter((item) => !ideas.includes(item)), ...yours]
  const waiting = open.length + ideas.length + reviews.length + own.length
  const asking = filter === 'needs-you'
  const askEntries: Entry[] = asking ? [
    ...(asksError ? [{ kind: 'note' as const, key: 'note' }] : []),
    ...open.map((ask) => ({ kind: 'ask' as const, key: askKey(ask), ask })),
  ] : []
  const entries: Entry[] = asking
    ? [
      ...askEntries,
      ...ideas.map((item) => ({ kind: 'proposal' as const, key: `card:${item.id}`, item })),
      ...reviews.map((item) => ({ kind: 'review' as const, key: `card:${item.id}`, item })),
      ...(own.length ? [{ kind: 'label' as const, key: 'yours', text: 'Yours' }] : []),
      ...own.map((item) => ({ kind: 'task' as const, key: item.id, item })),
    ]
    : [
      ...groupByStatus(placed).flatMap((group) => {
        const open = !shut.has(group.status)
        return [
          { kind: 'group' as const, key: group.status, text: groupLabel(group.status), count: group.items.length, open },
          ...(open ? group.items.map((item) => ({ kind: 'task' as const, key: item.id, item })) : []),
        ]
      }),
      ...(runs?.length ? [
        { kind: 'group' as const, key: 'runs', text: 'Between agents', count: runs.length, open: !shut.has('runs') },
        ...(shut.has('runs') ? [] : [
          ...runs.map((run) => ({ kind: 'run' as const, key: `run:${run.assignmentId}`, run })),
          ...(moreRuns ? [{ kind: 'more' as const, key: 'more-runs' }] : []),
        ]),
      ] : []),
    ]

  const draw = (entry: Entry) => {
    if (entry.kind === 'label') return <Label>{entry.text}</Label>
    if (entry.kind === 'group') return (
      <GroupLabel text={entry.text} count={entry.count} open={entry.open} onToggle={() => {
        const next = new Set(shut)
        if (entry.open) next.add(entry.key)
        else next.delete(entry.key)
        shutGroups.set(next)
      }} />
    )
    if (entry.kind === 'run') return <AssignmentRow item={entry.run} onOpen={() => onOpenRun?.(entry.run.assignmentId)} />
    if (entry.kind === 'more') return (
      <Pressable accessibilityRole="button" onPress={() => moreRuns?.()} style={({ pressed }) => ({ height: 48, justifyContent: 'center', paddingHorizontal: 18, opacity: pressed ? 0.6 : 1 })}>
        <T style={{ color: theme.muted, fontSize: 15.5, fontFamily: 'GeistMedium' }}>Show more</T>
      </Pressable>
    )
    if (entry.kind === 'task') return row(entry.item)
    if (entry.kind === 'note') return (
      <Pressable accessibilityRole="button" onPress={onRetryAsks} style={{ paddingHorizontal: 18, paddingBottom: 14 }}>
        <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>Questions from your agents could not load. Tap to try again.</T>
      </Pressable>
    )
    if (entry.kind === 'ask') {
      const { ask } = entry
      const agent = agentOf(ask)
      return ask.kind === 'question' ? (
        <QuestionCard ask={ask} agent={agent} onOpen={() => onOpenThread(ask)} onAnswer={(text) => answers.onAnswer(ask, text)} onSettled={() => settle(ask, `Sent to ${agent.name}`)} />
      ) : (
        <ApprovalAsk ask={ask} agent={agent} onOpen={() => onOpenThread(ask)} onDecide={(approved) => answers.onDecide(ask, approved)} onSettled={(approved) => settle(ask, approved ? 'Approved' : `${agent.name} won’t do it`)} />
      )
    }
    const { item } = entry
    if (entry.kind === 'proposal') return (
      <ProposalCard
        item={item}
        agent={people.get(item.proposal?.agentPrincipalId ?? '')}
        assignee={people.get(item.assigneePrincipalId ?? '')}
        onOpen={() => onOpen(item.id)}
        onApprove={() => answers.onApproveProposal(item)}
        onDismiss={canArchive(item) ? (reason) => archive(item, reason) : undefined}
      />
    )
    return (
      <ReviewCard
        item={item}
        assignee={people.get(item.assigneePrincipalId ?? '')}
        canComment={canEdit(item)}
        onOpen={() => onOpen(item.id)}
        onApprove={() => approveReview(item)}
        onChanges={(comment) => answers.onChanges(item, comment)}
      />
    )
  }
  // Fading is on the content, not the cell: the list itself moves the cells. In the long list rows only move, and one
  // that scrolls into view must not fade in.
  const cell = (entry: Entry) => (
    <Animated.View key={entry.key} entering={entry.kind === 'proposal' || entry.kind === 'review' || entry.kind === 'ask' || entry.kind === 'note' ? APPEAR : undefined} exiting={asking ? LEAVE : undefined}>
      {draw(entry)}
    </Animated.View>
  )

  const limit = items.length >= 2000 ? <T style={{ padding: 18, color: theme.muted, fontSize: 13 }}>Showing the first 2,000 tasks.</T> : null
  const visible = asking ? filterMobileWork(placed, 'needs-you', viewer) : placed

  const empty = layout !== 'Timeline' && !visible.length && !askEntries.length && (asking || layout !== 'List' || !runs?.length)
  const scroll = {
    contentInsetAdjustmentBehavior: 'automatic',
    automaticallyAdjustKeyboardInsets: true,
    keyboardDismissMode: 'interactive',
    keyboardShouldPersistTaps: 'handled',
    contentContainerStyle: { paddingBottom: END },
  } as const

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingTop: 4, paddingBottom: 12, paddingHorizontal: 16 }}>
        <NativeSegmented
          value={filter}
          onChange={onFilter}
          options={[{ label: waiting ? `Needs you ${waiting}` : 'Needs you', value: 'needs-you' }, { label: 'Everything', value: 'all' }]}
        />
      </View>
      {empty ? (
        <CreatureEmpty
          title={asking ? 'Nothing needs you' : 'No tasks yet'}
          detail={asking ? 'Everyone has what they need to keep going.' : 'Hand a task to an agent and track it here.'}
          action="New task"
          onAction={onCreate}
        />
      ) : layout === 'List' ? (
        // Changing the filter shows another list; nothing glides from one to the other.
        <LayoutAnimationConfig key={filter} skipEntering skipExiting>
          <Animated.FlatList
            {...scroll}
            data={entries}
            keyExtractor={(entry) => entry.key}
            renderItem={({ item }) => cell(item)}
            itemLayoutAnimation={glide}
            ListFooterComponent={limit}
          />
        </LayoutAnimationConfig>
      ) : layout === 'Board' ? (
        <WorkBoard
          columns={columnsByStatus(visible)}
          label={groupLabel}
          row={(item) => row(item, true)}
          canEdit={canEdit}
          menu={(item) => { const now = current.get(item.id) ?? item; return taskMenu(now, taskActions(now)) }}
          onDrop={drop}
          glide={glide}
          above={askEntries.map(cell)}
          below={limit}
          scroll={scroll}
          end={END}
        />
      ) : (
        <WorkTimeline
          items={visible.map((item) => current.get(item.id) ?? item)}
          people={people}
          today={today}
          onOpen={onOpen}
          canEdit={canEdit}
          onSchedule={onSchedule}
          onDates={reschedule}
          above={askEntries.map(cell)}
          below={limit}
          scroll={scroll}
        />
      )}
    </View>
  )
}

function Label({ children }: { children: string }) {
  const { theme } = useTheme()
  return <T accessibilityRole="header" style={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 7, fontSize: 14, fontFamily: 'GeistMedium', color: theme.muted }}>{children}</T>
}

/** A group's name, which shuts and opens it. */
function GroupLabel({ text, count, open, onToggle }: { text: string; count: number; open: boolean; onToggle: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${text}, ${count}`}
      accessibilityState={{ expanded: open }}
      onPress={() => { hapticSelect(); onToggle() }}
      style={({ pressed }) => ({ height: 44, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 18, paddingTop: 6, opacity: pressed ? 0.6 : 1 })}
    >
      <T style={{ fontSize: 14, fontFamily: 'GeistMedium', color: theme.muted }}>{text}</T>
      <T style={{ fontSize: 14, color: theme.mutedLight, fontVariant: ['tabular-nums'] }}>{String(count)}</T>
      <Image alt="" source={open ? 'sf:chevron.down' : 'sf:chevron.right'} style={{ width: 10, height: 10 }} contentFit="contain" tintColor={theme.mutedLight as string} />
    </Pressable>
  )
}
