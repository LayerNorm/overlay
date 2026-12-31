import React, { useRef, useState } from 'react'
import { View, useWindowDimensions, type ScrollViewProps } from 'react-native'
import { ImpactFeedbackStyle } from 'expo-haptics'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useDerivedValue, useScrollOffset, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import type { WorkItem, WorkStatus } from '@overlay/app-core'
import { neighborsForSlot, slotFromPointer } from '../../../../src/shared/work/placement'
import type { WorkGroup } from '../../../../src/shared/work/query'
import { useEdgeScroll } from '../../hooks/useEdgeScroll'
import type { useListGlide } from '../../hooks/useListGlide'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticSelect } from '../../lib/haptics'
import { move } from '../../lib/motion'
import { openMenuAt, type MenuGroups } from '../motion/HoldMenu'
import { APPEAR, LEAVE } from '../motion/transitions'
import { T } from '../shell/primitives'

const COLUMN = 268
const HOLD_MS = 260
/** Moved less than this, a hold asks for the menu instead of dragging. */
const STILL = 10

type Held = { item: WorkItem; width: number; height: number }
type Place = { status: WorkStatus; slot: number }

/**
 * Every status side by side. Hold a card and drag it to another place or column; the board scrolls along when it nears
 * an edge. Held and let go without moving, a card shows its menu.
 */
export function WorkBoard({ columns, label, row, canEdit, menu, onDrop, glide, above, below, scroll, end }: {
  columns: readonly WorkGroup[]
  label: (status: WorkStatus) => string
  row: (item: WorkItem) => React.ReactNode
  canEdit: (item: WorkItem) => boolean
  menu: (item: WorkItem) => MenuGroups
  onDrop: (item: WorkItem, to: { status: WorkStatus; afterId: string | null; beforeId: string | null }) => void
  glide: ReturnType<typeof useListGlide>
  above?: React.ReactNode
  below?: React.ReactNode
  scroll: ScrollViewProps
  /** The space `scroll` leaves under everything. */
  end: number
}) {
  const { theme, isDark } = useTheme()
  const { width: pageWidth } = useWindowDimensions()
  const [pageHeight, setPageHeight] = useState(0)
  const { bottom } = useSafeAreaInsets()
  const [top, setTop] = useState(0)
  const contentHeight = useSharedValue(0)
  const box = useRef<View>(null)
  const page = useAnimatedRef<Animated.ScrollView>()
  const strip = useAnimatedRef<Animated.ScrollView>()
  const pageY = useScrollOffset(page)
  const stripX = useScrollOffset(strip)
  const pageEnd = useDerivedValue(() => Math.max(0, contentHeight.get() - pageHeight))
  const stripEnd = useSharedValue(0)
  // Where the finger is on this view, and where on the card it holds it.
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const grip = useSharedValue({ x: 0, y: 0 })
  const up = useSharedValue(0)
  const [held, setHeld] = useState<Held | null>(null)
  const [place, setPlace] = useState<Place | null>(null)
  const placeNow = useRef<Place | null>(null)
  const heldNow = useRef<Held | null>(null)
  /** The card a finger is on. It can let go before the card has been measured. */
  const touched = useRef<string | null>(null)
  /** Where this view starts on the screen. */
  const origin = useSharedValue({ x: 0, y: 0 })
  // Measured by the layout, relative to the row of columns and to the column.
  const columnAt = useRef(new Map<WorkStatus, number>())
  const cardAt = useRef(new Map<string, { y: number; height: number }>())
  useEdgeScroll({ list: strip, offset: stripX, end: stripEnd, finger: x, size: pageWidth, horizontal: true, active: Boolean(held) })
  useEdgeScroll({ list: page, offset: pageY, end: pageEnd, finger: y, size: pageHeight, active: Boolean(held) })

  const go = (next: Place | null) => {
    if (next?.status === placeNow.current?.status && next?.slot === placeNow.current?.slot) return
    if (next && placeNow.current) hapticSelect()
    placeNow.current = next
    setPlace(next)
  }
  const locate = (fingerX: number, cardTop: number, scrolledX: number, scrolledY: number) => {
    const card = heldNow.current
    if (!card) return
    const across = fingerX + scrolledX
    const column = [...columns].sort((a, b) => distance(columnAt.current.get(a.status), across) - distance(columnAt.current.get(b.status), across))[0]
    // Only an agent proposes, so nothing is dropped into Proposed. Moving an idea out of it approves it.
    if (!column || (column.status === 'proposed' && card.item.status !== 'proposed')) return go(null)
    const middle = cardTop + card.height / 2 + scrolledY - top
    const others = column.items.filter((item) => item.id !== card.item.id)
    go({ status: column.status, slot: slotFromPointer(others.map((item) => { const at = cardAt.current.get(item.id); return at ? at.y + at.height / 2 : 0 }), middle) })
  }
  useAnimatedReaction(
    () => ({ x: Math.round(x.get() / 4) * 4, y: Math.round((y.get() - grip.get().y) / 4) * 4, left: Math.round(stripX.get() / 4) * 4, top: Math.round(pageY.get() / 4) * 4 }),
    (now, before) => {
      if (held && (!before || now.x !== before.x || now.y !== before.y || now.left !== before.left || now.top !== before.top)) scheduleOnRN(locate, now.x, now.y, now.left, now.top)
    },
  )

  const lift = (item: WorkItem, card: React.RefObject<View | null>, touchX: number, touchY: number) => {
    touched.current = item.id
    card.current?.measureInWindow((left, cardTop, width, height) => {
      box.current?.measureInWindow((boxX, boxY) => {
        if (touched.current !== item.id) return
        origin.set({ x: boxX, y: boxY })
        grip.set({ x: touchX - left, y: touchY - cardTop })
        x.set(touchX - boxX)
        y.set(touchY - boxY)
        up.set(move(1, 'grow'))
        hapticImpact(ImpactFeedbackStyle.Medium)
        heldNow.current = { item, width, height }
        setHeld(heldNow.current)
      })
    })
  }
  const drop = (item: WorkItem, moved: boolean, touchX: number, touchY: number) => {
    const target = placeNow.current
    const lifted = heldNow.current
    touched.current = null
    heldNow.current = null
    placeNow.current = null
    setHeld(null)
    setPlace(null)
    up.set(0)
    if (!moved) {
      openMenuAt({ x: touchX, y: touchY }, menu(item))
      return
    }
    if (!target || !lifted) return
    const column = columns.find((group) => group.status === target.status)?.items ?? []
    const others = column.filter((other) => other.id !== item.id)
    if (item.status === target.status && column.findIndex((other) => other.id === item.id) === target.slot) return
    hapticImpact()
    onDrop(item, { status: target.status, ...neighborsForSlot(others, target.slot) })
  }

  const floating = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.get() - grip.get().x },
      { translateY: y.get() - grip.get().y },
      { scale: 1 + 0.04 * up.get() },
      { rotate: `${1.6 * up.get()}deg` },
    ],
  }))
  return (
    <View
      ref={box}
      collapsable={false}
      onLayout={(event) => setPageHeight(event.nativeEvent.layout.height)}
      style={{ flex: 1 }}
    >
      <Animated.ScrollView {...scroll} ref={page} scrollEnabled={!held} onContentSizeChange={(_, height) => contentHeight.set(height)}>
        {above}
        <View onLayout={(event) => { setTop(event.nativeEvent.layout.y) }}>
          <Animated.ScrollView
            ref={strip}
            horizontal
            scrollEnabled={!held}
            showsHorizontalScrollIndicator={false}
            onContentSizeChange={(width) => stripEnd.set(Math.max(0, width - pageWidth))}
            // Short columns leave room below them, which moves the board sideways too.
            contentContainerStyle={{ paddingHorizontal: 16, gap: 10, alignItems: 'flex-start', minHeight: Math.max(0, pageHeight - top - bottom - end) }}
          >
            {columns.map((group) => {
              const slot = held && place?.status === group.status ? place.slot : -1
              let index = 0
              return (
                <View
                  key={group.status}
                  onLayout={(event) => columnAt.current.set(group.status, event.nativeEvent.layout.x)}
                  style={{ width: COLUMN, minHeight: 130, borderWidth: 1, borderColor: slot >= 0 ? theme.mutedLight : theme.border, borderRadius: 22, borderCurve: 'continuous', padding: 8, gap: 6 }}
                >
                  <T accessibilityRole="header" style={{ paddingHorizontal: 8, paddingVertical: 6, fontSize: 14, fontFamily: 'GeistMedium', color: theme.muted }}>{`${label(group.status)} · ${group.items.length}`}</T>
                  {group.items.map((item) => {
                    const lifted = held?.item.id === item.id
                    const here = !lifted && index++ === slot
                    return (
                      <React.Fragment key={item.id}>
                        {here ? <DropLine /> : null}
                        <Animated.View layout={glide} entering={APPEAR} exiting={LEAVE} onLayout={(event) => { const { y: cardY, height } = event.nativeEvent.layout; cardAt.current.set(item.id, { y: cardY, height }) }}>
                          <Card enabled={canEdit(item)} faded={lifted} x={x} y={y} origin={origin} onLift={(card, touchX, touchY) => lift(item, card, touchX, touchY)} onDrop={(moved, touchX, touchY) => drop(item, moved, touchX, touchY)}>{row(item)}</Card>
                        </Animated.View>
                      </React.Fragment>
                    )
                  })}
                  {slot >= index ? <DropLine /> : null}
                </View>
              )
            })}
          </Animated.ScrollView>
        </View>
        {below}
      </Animated.ScrollView>
      {held ? (
        <Animated.View pointerEvents="none" accessibilityElementsHidden style={[{ position: 'absolute', left: 0, top: 0, width: held.width, borderRadius: 16, borderCurve: 'continuous', backgroundColor: theme.background, boxShadow: isDark ? '0 12px 30px rgba(0,0,0,0.5)' : '0 12px 30px rgba(0,0,0,0.18)' }, floating]}>
          {row(held.item)}
        </Animated.View>
      ) : null}
    </View>
  )
}

/** How far a point is from a column that starts at `left`. */
function distance(left: number | undefined, at: number) {
  return left === undefined ? Infinity : Math.max(0, left - at, at - left - COLUMN)
}

/** Where the card will land. */
function DropLine() {
  const { theme } = useTheme()
  return <View style={{ height: 3, marginHorizontal: 10, borderRadius: 2, backgroundColor: theme.muted }} />
}

function Card({ enabled, faded, x, y, origin, onLift, onDrop, children }: {
  enabled: boolean
  faded: boolean
  x: SharedValue<number>
  y: SharedValue<number>
  origin: SharedValue<{ x: number; y: number }>
  onLift: (card: React.RefObject<View | null>, x: number, y: number) => void
  onDrop: (moved: boolean, x: number, y: number) => void
  children: React.ReactNode
}) {
  const card = useRef<View>(null)
  const started = useSharedValue(false)
  const moved = useSharedValue(false)
  const lift = (touchX: number, touchY: number) => onLift(card, touchX, touchY)
  const hold = Gesture.Pan()
    .enabled(enabled)
    .activateAfterLongPress(HOLD_MS)
    // Moving 10 points means scrolling. Without this, landing on exactly 10 lifts the card at once.
    .minDistance(20)
    .onStart((event) => {
      started.set(true)
      moved.set(false)
      scheduleOnRN(lift, event.absoluteX, event.absoluteY)
    })
    .onUpdate((event) => {
      if (Math.abs(event.translationX) + Math.abs(event.translationY) > STILL) moved.set(true)
      x.set(event.absoluteX - origin.get().x)
      y.set(event.absoluteY - origin.get().y)
    })
    .onFinalize((event) => {
      if (!started.get()) return
      started.set(false)
      scheduleOnRN(onDrop, moved.get(), event.absoluteX, event.absoluteY)
    })
  return (
    <GestureDetector gesture={hold}>
      <View ref={card} collapsable={false} style={{ opacity: faded ? 0.3 : 1 }}>{children}</View>
    </GestureDetector>
  )
}
