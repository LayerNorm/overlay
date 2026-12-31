import React, { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import type { WorkItem, WorkPerson, WorkStatus } from '@overlay/app-core'
import { formatWorkStartAt } from '../../../../src/shared/work/dates'
import { useTheme } from '../../hooks/useTheme'
import { move } from '../../lib/motion'
import { dueLabel, WORK_STATUS_LABELS, WORK_STATUSES } from '../../lib/work'
import { HoldMenu, type MenuGroups } from '../motion/HoldMenu'
import { T } from '../shell/primitives'
import { SwipeRow, type SwipeAction } from '../ui/SwipeRow'
import { WorkAvatar, WorkStatusIcon } from './WorkParts'

export type TaskActions = {
  onOpen: () => void
  /** Marks it done, or opens it again. */
  onToggle: () => void
  onTomorrow: () => void
  onSchedule: () => void
  onStatus: (status: WorkStatus) => void
  onEdge: (edge: 'top' | 'end') => void
  /** Left out for someone who may not archive it. */
  onArchive?: () => void
}

/** The circle fills with a check when a task is finished, and empties when it opens again. */
export function TaskCheck({ status, before, size = 24 }: { status: WorkStatus; before?: WorkStatus; size?: number }) {
  const { theme } = useTheme()
  const done = status === 'done'
  const [first] = useState(done)
  const amount = useSharedValue(done ? 1 : 0)
  // Empty until it changes. See `lib/motion.ts`.
  const changed = useSharedValue(false)
  useEffect(() => {
    if (done === first && !changed.get()) return
    changed.set(true)
    amount.set(move(done ? 1 : 0, done ? 'grow' : 'shrink'))
  }, [amount, changed, done, first])
  const check = useAnimatedStyle(() => (changed.get() ? { opacity: Math.min(1, amount.get() * 2), transform: [{ scale: 0.4 + 0.6 * amount.get() }] } : {}))
  return (
    <View style={{ width: size, height: size }}>
      <WorkStatusIcon status={done ? (before && before !== 'done' ? before : 'todo') : status} theme={theme} size={size} />
      <Animated.View style={[{ position: 'absolute', opacity: first ? 1 : 0 }, check]}><WorkStatusIcon status="done" theme={theme} size={size} /></Animated.View>
    </View>
  )
}

/** A line drawn through finished words, from the first letter to the last. */
export function Struck({ done, children }: { done: boolean; children: React.ReactNode }) {
  const { theme } = useTheme()
  const [first] = useState(done)
  const amount = useSharedValue(done ? 1 : 0)
  const changed = useSharedValue(false)
  useEffect(() => {
    if (done === first && !changed.get()) return
    changed.set(true)
    amount.set(withTiming(done ? 1 : 0, { duration: 320, easing: Easing.bezier(0.3, 0.7, 0.2, 1) }))
  }, [amount, changed, done, first])
  const line = useAnimatedStyle(() => (changed.get() ? { opacity: 1, transform: [{ scaleX: amount.get() }] } : {}))
  return (
    <View style={{ alignSelf: 'flex-start', maxWidth: '100%' }}>
      {children}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: '52%', height: 1.5, backgroundColor: theme.mutedLight, transformOrigin: 'left', opacity: first ? 1 : 0 }, line]} />
    </View>
  )
}

/** What holding a task offers. */
export function taskMenu(item: WorkItem, actions: TaskActions): MenuGroups {
  const done = item.status === 'done'
  return [
    [
      ...(item.status !== 'proposed' ? [{ label: done ? 'Reopen' : 'Done', icon: done ? 'arrow.uturn.backward' : 'checkmark.circle', onPress: actions.onToggle }] : []),
      ...(done ? [] : [{ label: 'Due tomorrow', icon: 'sun.max', onPress: actions.onTomorrow }]),
      { label: 'Schedule', icon: 'calendar', onPress: actions.onSchedule },
    ],
    // Nothing moves into Proposed. Moving a proposal out of it approves it.
    WORK_STATUSES.filter((status) => status !== item.status && status !== 'proposed' && status !== 'done')
      .map((status) => ({ label: `Move to ${WORK_STATUS_LABELS[status]}`, icon: STATUS_SYMBOLS[status], onPress: () => actions.onStatus(status) })),
    [
      { label: 'Move to top', icon: 'arrow.up.to.line', onPress: () => actions.onEdge('top') },
      { label: 'Move to bottom', icon: 'arrow.down.to.line', onPress: () => actions.onEdge('end') },
      ...(actions.onArchive ? [{ label: 'Archive', icon: 'archivebox', destructive: true, onPress: actions.onArchive }] : []),
    ],
  ]
}

/** One task: a circle to finish it, what it is, when it is due, and who has it. */
export function TaskRow({ item, before, person, today, editable, compact = false, actions }: {
  item: WorkItem
  /** What it was a moment ago, while it stays put to show the change. */
  before?: WorkStatus
  person?: WorkPerson
  today: string
  editable: boolean
  /** A card on the board. */
  compact?: boolean
  actions: TaskActions
}) {
  const { theme } = useTheme()
  const done = item.status === 'done'
  // Only an agent proposes, and finishing an idea nobody approved makes no sense.
  const finishes = editable && item.status !== 'proposed'
  const groups = (): MenuGroups => (editable ? taskMenu(item, actions) : [])
  const spoken = groups().flat()
  const [now] = useState(Date.now)
  const detail = item.blocked && !done ? 'Blocked' : item.startAt !== null && item.startAt > now && !done ? `Starts ${formatWorkStartAt(item.startAt)}` : done ? 'Done' : item.dueDate ? dueLabel(item.dueDate, today) : ''
  const check = <TaskCheck status={item.status} before={before} size={compact ? 18 : 24} />
  const checkStyle = { justifyContent: 'center' as const, paddingLeft: compact ? 12 : 18, paddingRight: 12 }

  const line = (
    <View style={{ minHeight: compact ? 52 : 60, flexDirection: 'row', alignItems: 'stretch', ...(compact ? { borderRadius: 16, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle } : {}) }}>
      {finishes ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
          accessibilityLabel={`${done ? 'Reopen' : 'Finish'} ${item.title}`}
          onPress={actions.onToggle}
          style={checkStyle}
        >
          {check}
        </Pressable>
      ) : <View style={checkStyle}>{check}</View>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[item.title, WORK_STATUS_LABELS[item.status], done ? '' : detail, person?.displayName ?? 'Unassigned'].filter(Boolean).join(', ')}
        accessibilityActions={spoken.map((action) => ({ name: action.label, label: action.label }))}
        onAccessibilityAction={(event) => spoken.find((action) => action.label === event.nativeEvent.actionName)?.onPress()}
        onPress={actions.onOpen}
        style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingRight: compact ? 12 : 18, paddingVertical: 10, opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flex: 1 }}>
          <Struck done={done}>
            <T numberOfLines={1} style={{ color: done ? theme.mutedLight : theme.foreground, fontSize: compact ? 15 : 17, lineHeight: compact ? 20 : 23, letterSpacing: -0.15 }}>{item.title}</T>
          </Struck>
          {detail ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: compact ? 13 : 14, lineHeight: 19 }}>{detail}</T> : null}
        </View>
        <WorkAvatar person={person} size={compact ? 24 : 32} working={item.status === 'progress'} />
      </Pressable>
    </View>
  )
  // On the board a hold drags the card, so the board shows the menu itself.
  if (!editable || compact) return line
  const held = <HoldMenu groups={groups} background={theme.background as string}>{line}</HoldMenu>
  const leading: SwipeAction[] = finishes ? [done
    ? { label: 'Reopen', icon: 'arrow.uturn.backward', onPress: actions.onToggle }
    : { label: 'Done', icon: 'checkmark', onPress: actions.onToggle }] : []
  const trailing: SwipeAction[] = [
    done ? { label: 'Schedule', icon: 'calendar', onPress: actions.onSchedule } : { label: 'Tomorrow', icon: 'sun.max', onPress: actions.onTomorrow },
    ...(actions.onArchive ? [{ label: 'Archive', icon: 'archivebox', removes: true, onPress: actions.onArchive }] : []),
  ]
  return <SwipeRow leading={leading} trailing={trailing}>{held}</SwipeRow>
}

const STATUS_SYMBOLS: Record<WorkStatus, string> = {
  proposed: 'lightbulb',
  backlog: 'circle.dashed',
  todo: 'circle',
  progress: 'circle.lefthalf.filled',
  review: 'eye',
  done: 'checkmark.circle',
}
