import React, { useState } from 'react'
import { Pressable, View, useWindowDimensions, type ScrollViewProps } from 'react-native'
import { Image } from 'expo-image'
import { ImpactFeedbackStyle } from 'expo-haptics'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useDerivedValue, useScrollOffset, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { WorkItem, WorkPerson } from '@overlay/app-core'
import { addDays, dayOfWeek, diffDays, formatWorkDate, formatWorkDateRange } from '../../../../src/shared/work/dates'
import {
  applyDrag, barLayout, buildTimelineRows, sameSpan, spanToDates, timelineRange, type DragMode, type Point, type Span, type TimelineRange, type TimelineRow,
} from '../../../../src/shared/work/timeline'
import { useEdgeScroll } from '../../hooks/useEdgeScroll'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticSelect } from '../../lib/haptics'
import { WORK_STATUS_LABELS } from '../../lib/work'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { WorkAvatar } from './WorkParts'

const DAY = 50
const ROW = 62
const HEADER = 56
const BAR = 30
/** Where a bar starts in its row, under the task's name. */
const BAR_TOP = 24
/** Before and after what is on the screen, so scrolling never outruns it. */
const SPARE_DAYS = 10
const SPARE_ROWS = 6
const HOLD_MS = 180
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type Dated = TimelineRow & { span: Span }
type Drag = { id: string; span: Span }

/**
 * Tasks on a calendar that scrolls sideways. Hold a bar to move it, or pull its end to change how long it takes. A line
 * runs from a task to the one that waits for it; it is red when that one starts too early.
 */
export function WorkTimeline({ items, people, today, onOpen, canEdit, onSchedule, onDates, above, below, scroll }: {
  items: readonly WorkItem[]
  people: ReadonlyMap<string, WorkPerson>
  today: string
  onOpen: (id: string) => void
  canEdit: (item: WorkItem) => boolean
  onSchedule: (item: WorkItem) => void
  onDates: (item: WorkItem, dates: { startDate: string; dueDate: string }) => void
  above?: React.ReactNode
  below?: React.ReactNode
  scroll: ScrollViewProps
}) {
  const { theme, isDark } = useTheme()
  const { width } = useWindowDimensions()
  const [pageHeight, setPageHeight] = useState(0)
  const [top, setTop] = useState(0)
  const [drag, setDrag] = useState<Drag | null>(null)
  const all = buildTimelineRows(items)
  const rows = all.filter((row): row is Dated => row.span !== null)
  // Kept while the page is open: moving a task must not move the days under the finger.
  const [range] = useState<TimelineRange>(() => {
    const { start, days } = timelineRange(rows, today)
    return { start: addDays(start, -28), days: days + 112 }
  })
  const page = useAnimatedRef<Animated.ScrollView>()
  const strip = useAnimatedRef<Animated.ScrollView>()
  const pageY = useScrollOffset(page)
  const toToday = Math.max(0, diffDays(range.start, today) * DAY - 12)
  // It opens at today, which is not a scroll, so it is told where it starts.
  const stripX = useScrollOffset(strip, useSharedValue(toToday))
  const stripEnd = useSharedValue(Math.max(0, range.days * DAY - width))
  const finger = useSharedValue(0)
  useEdgeScroll({ list: strip, offset: stripX, end: stripEnd, finger, size: width, horizontal: true, active: Boolean(drag) })

  // Only the days and rows near the screen are drawn.
  const [seen, setSeen] = useState({ day: Math.floor(toToday / DAY), row: 0 })
  useAnimatedReaction(
    () => ({ day: Math.floor(stripX.get() / DAY / 5) * 5, row: Math.max(0, Math.floor((pageY.get() - top - HEADER) / ROW / 3) * 3) }),
    (now, before) => { if (before && (now.day !== before.day || now.row !== before.row)) scheduleOnRN(setSeen, now) },
  )
  const firstDay = Math.max(0, seen.day - SPARE_DAYS)
  const lastDay = Math.min(range.days, seen.day + Math.ceil(width / DAY) + SPARE_DAYS)
  const firstRow = Math.max(0, seen.row - SPARE_ROWS)
  const lastRow = Math.min(rows.length, seen.row + Math.ceil((pageHeight || 800) / ROW) + SPARE_ROWS)
  const spanOf = (row: Dated) => (drag?.id === row.item.id ? drag.span : row.span)

  const index = new Map(rows.map((row, at) => [row.item.id, at]))
  const lines = rows.flatMap((row, at) => row.item.blockedBy.flatMap((id) => {
    const from = index.get(id)
    // A task always takes as long as its own pieces, so waiting for one of them is no conflict.
    if (from === undefined || rows[from]!.item.parentId === row.item.id || Math.max(from, at) < firstRow || Math.min(from, at) >= lastRow) return []
    const blocker = spanOf(rows[from]!)
    const waiting = spanOf(row)
    const a = barLayout(blocker, range, DAY)
    const b = barLayout(waiting, range, DAY)
    const y = (row: number) => HEADER + row * ROW + BAR_TOP + BAR / 2
    return [{ id: `${id}:${row.item.id}`, late: waiting.start <= blocker.end, ...arrowParts({ x: a.left + a.width - 3, y: y(from) }, { x: b.left + 3, y: y(at) }) }]
  }))
  const undated = all.filter((row) => !row.span)
  const month = addDays(range.start, Math.max(0, Math.min(range.days - 1, seen.day + 1)))
  const red = isDark ? '#f87171' : '#dc2626'

  return (
    <View style={{ flex: 1 }} onLayout={(event) => setPageHeight(event.nativeEvent.layout.height)}>
      <Animated.ScrollView {...scroll} ref={page} scrollEnabled={!drag}>
        {above}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 6 }}>
          <T style={{ color: theme.foreground, fontSize: 17, fontFamily: 'GeistSemibold' }}>{new Date(`${month}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to today"
            onPress={() => { hapticSelect(); strip.current?.scrollTo({ x: toToday, animated: true }) }}
            style={({ pressed }) => ({ height: 34, borderRadius: 17, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: theme.surfaceSubtle, opacity: pressed ? 0.6 : 1 })}
          >
            <T style={{ color: theme.foreground, fontSize: 14.5, fontFamily: 'GeistMedium' }}>Today</T>
          </Pressable>
        </View>
        <View onLayout={(event) => setTop(event.nativeEvent.layout.y)}>
          <Animated.ScrollView ref={strip} horizontal scrollEnabled={!drag} showsHorizontalScrollIndicator={false} contentOffset={{ x: toToday, y: 0 }}>
            <View style={{ width: range.days * DAY, height: HEADER + Math.max(1, rows.length) * ROW + 8 }}>
              {Array.from({ length: Math.max(0, lastDay - firstDay) }, (_, at) => {
                const day = firstDay + at
                const date = addDays(range.start, day)
                const now = date === today
                return (
                  <View key={date} accessible accessibilityLabel={now ? 'Today' : formatWorkDate(date, today)} style={{ position: 'absolute', left: day * DAY, top: 0, bottom: 0, width: DAY, alignItems: 'center', paddingTop: 4, borderLeftWidth: now ? 1.5 : 0.5, borderColor: now ? theme.mutedLight : theme.border }}>
                    <T style={{ color: now ? theme.foreground : theme.muted, fontSize: 12.5, fontFamily: now ? 'GeistSemibold' : 'Geist' }}>{now ? 'Today' : WEEKDAYS[dayOfWeek(date)]}</T>
                    <T style={{ color: now ? theme.foreground : theme.muted, fontSize: 16, fontFamily: now ? 'GeistSemibold' : 'GeistMedium', fontVariant: ['tabular-nums'] }}>{String(Number(date.slice(8)))}</T>
                  </View>
                )
              })}
              {lines.map((line) => (
                <View key={line.id} pointerEvents="none" accessibilityElementsHidden style={{ position: 'absolute', left: 0, top: 0 }}>
                  {line.parts.map((part, at) => <View key={at} style={{ position: 'absolute', ...part, backgroundColor: line.late ? red : theme.mutedLight }} />)}
                  <Image alt="" source="sf:chevron.right" style={{ position: 'absolute', left: line.head.x - 7, top: line.head.y - 5, width: 6, height: 10 }} contentFit="contain" tintColor={line.late ? red : (theme.mutedLight as string)} />
                </View>
              ))}
              {rows.slice(firstRow, lastRow).map((row, at) => (
                <Row
                  key={row.item.id}
                  row={row}
                  y={HEADER + (firstRow + at) * ROW}
                  shown={spanOf(row)}
                  dragging={drag?.id === row.item.id}
                  person={people.get(row.item.assigneePrincipalId ?? '')}
                  range={range}
                  today={today}
                  width={width}
                  stripX={stripX}
                  finger={finger}
                  editable={row.kind === 'task' && canEdit(row.item)}
                  onOpen={() => onOpen(row.item.id)}
                  onSchedule={() => onSchedule(row.item)}
                  onDrag={(span) => setDrag(span && { id: row.item.id, span })}
                  onDates={(span) => onDates(row.item, spanToDates(span))}
                />
              ))}
            </View>
          </Animated.ScrollView>
        </View>
        {!rows.length ? <T style={{ textAlign: 'center', color: theme.muted, fontSize: 15, paddingVertical: 24 }}>No task has a date yet.</T> : null}
        {undated.length ? (
          <View style={{ paddingHorizontal: 16, paddingTop: 18 }}>
            <Group label="No date" inset={16}>
              {undated.map(({ item }) => <GroupRow key={item.id} title={item.title} value={canEdit(item) ? 'Set dates' : undefined} onPress={() => (canEdit(item) ? onSchedule(item) : onOpen(item.id))} />)}
            </Group>
          </View>
        ) : null}
        {below}
      </Animated.ScrollView>
    </View>
  )
}

function Row({ row, y, shown, dragging, person, range, today, width, stripX, finger, editable, onOpen, onSchedule, onDrag, onDates }: {
  row: Dated
  y: number
  /** Where it is now, while it is being dragged. */
  shown: Span
  dragging: boolean
  person?: WorkPerson
  range: TimelineRange
  today: string
  width: number
  stripX: SharedValue<number>
  finger: SharedValue<number>
  editable: boolean
  onOpen: () => void
  onSchedule: () => void
  onDrag: (span: Span | null) => void
  onDates: (span: Span) => void
}) {
  const { theme, isDark } = useTheme()
  const { item, span, kind } = row
  const done = item.status === 'done'
  const bar = barLayout(shown, range, DAY)
  // The name stays on the screen while its bar is off to one side.
  const name = useAnimatedStyle(() => ({ transform: [{ translateX: Math.min(Math.max(bar.left + 5, stripX.get() + 14), stripX.get() + width - 130) }] }))

  const mode = useSharedValue<DragMode>('move')
  const pull = useSharedValue(0)
  const from = useSharedValue(0)
  const held = useSharedValue(false)
  const days = useDerivedValue(() => (held.get() ? Math.round((pull.get() + stripX.get() - from.get()) / DAY) : 0))
  const follow = (moved: number, how: DragMode) => {
    hapticSelect()
    onDrag(applyDrag(span, how, moved))
  }
  useAnimatedReaction(() => days.get(), (now, before) => {
    if (held.get() && before !== null && now !== before) scheduleOnRN(follow, now, mode.get())
  })
  const start = (how: DragMode) => {
    hapticImpact(ImpactFeedbackStyle.Medium)
    onDrag(applyDrag(span, how, 0))
  }
  const finish = (moved: number, how: DragMode) => {
    onDrag(null)
    const next = applyDrag(span, how, moved)
    if (!sameSpan(next, span)) onDates(next)
  }
  const pan = (how: DragMode) => {
    const gesture = Gesture.Pan().enabled(editable)
    return (how === 'move' ? gesture.activateAfterLongPress(HOLD_MS).minDistance(20) : gesture.activeOffsetX([-4, 4]).failOffsetY([-14, 14]))
      .onStart((event) => {
        mode.set(how)
        pull.set(0)
        from.set(stripX.get())
        finger.set(event.absoluteX)
        held.set(true)
        scheduleOnRN(start, how)
      })
      .onUpdate((event) => {
        pull.set(event.translationX)
        finger.set(event.absoluteX)
      })
      .onFinalize(() => {
        if (!held.get()) return
        const moved = days.get()
        held.set(false)
        scheduleOnRN(finish, moved, how)
      })
  }
  const nudge = (how: DragMode, by: number) => { const next = applyDrag(span, how, by); if (!sameSpan(next, span)) onDates(next) }
  const actions = editable ? [
    { name: 'Move a day later', run: () => nudge('move', 1) },
    { name: 'Move a day earlier', run: () => nudge('move', -1) },
    { name: 'End a day later', run: () => nudge('end', 1) },
    { name: 'End a day earlier', run: () => nudge('end', -1) },
    { name: 'Schedule', run: onSchedule },
  ] : []
  const color = done ? (isDark ? '#26262b' : '#f1f1f3') : isDark ? '#3b3b42' : '#e4e4e8'
  return (
    <>
      <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', left: 0, top: y, width: 240, zIndex: 1 }, name]}>
        <Pressable accessibilityElementsHidden onPress={onOpen} style={{ height: BAR_TOP, justifyContent: 'center', alignSelf: 'flex-start', maxWidth: 240 }}>
          <T numberOfLines={1} style={{ color: dragging ? theme.foreground : done ? theme.mutedLight : theme.foreground, fontSize: 14, fontFamily: kind === 'objective' || dragging ? 'GeistSemibold' : 'Geist' }}>{dragging ? formatWorkDateRange(shown.start, shown.end, today) : item.title}</T>
        </Pressable>
      </Animated.View>
      <GestureDetector gesture={pan('move')}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[item.title, WORK_STATUS_LABELS[item.status], formatWorkDateRange(shown.start, shown.end, today)].join(', ')}
          accessibilityActions={actions.map(({ name }) => ({ name, label: name }))}
          onAccessibilityAction={(event) => actions.find((action) => action.name === event.nativeEvent.actionName)?.run()}
          onPress={onOpen}
          style={{
            position: 'absolute', left: bar.left + 3, top: y + BAR_TOP + (kind === 'objective' ? 9 : 0), width: bar.width - 6, height: kind === 'objective' ? 12 : BAR,
            borderRadius: 15, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', paddingLeft: 5, backgroundColor: kind === 'objective' ? theme.muted : color,
            boxShadow: dragging ? '0 8px 20px rgba(0,0,0,0.22)' : undefined,
          }}
        >
          {kind === 'objective' ? null : <View style={{ opacity: done ? 0.5 : 1 }}><WorkAvatar person={person} size={20} /></View>}
        </Pressable>
      </GestureDetector>
      {editable ? (
        <GestureDetector gesture={pan('end')}>
          <View accessibilityElementsHidden collapsable={false} style={{ position: 'absolute', left: bar.left + bar.width - 20, top: y + BAR_TOP - 5, width: 32, height: BAR + 10, justifyContent: 'center', paddingLeft: 7 }}>
            <View style={{ width: 3, height: 13, borderRadius: 2, backgroundColor: theme.mutedLight }} />
          </View>
        </GestureDetector>
      ) : null}
    </>
  )
}

type Part = { left: number; top: number; width: number; height: number }
const LINE = 1.5

/** The straight pieces of a line from the end of one bar to the start of another, and where its arrowhead goes. */
export function arrowParts(from: Point, to: Point): { parts: Part[]; head: Point } {
  const across = (a: number, b: number, y: number): Part => ({ left: Math.min(a, b), top: y, width: Math.abs(b - a) + LINE, height: LINE })
  const down = (x: number, a: number, b: number): Part => ({ left: x, top: Math.min(a, b), width: LINE, height: Math.abs(b - a) + LINE })
  const out = from.x + 8
  const into = to.x - 9
  if (into >= out) return { parts: [across(from.x, out, from.y), down(out, from.y, to.y), across(out, to.x - 2, to.y)], head: to }
  // No room for a plain corner, so it goes around, between the two rows.
  const lane = Math.max(from.y, to.y) - ROW / 2 - 4
  return { parts: [across(from.x, out, from.y), down(out, from.y, lane), across(into, out, lane), down(into, lane, to.y), across(into, to.x - 2, to.y)], head: to }
}
