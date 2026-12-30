import React, { useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { ImpactFeedbackStyle } from 'expo-haptics'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { interpolate, useAnimatedReaction, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useContentWidth } from '../../hooks/useContentWidth'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact } from '../../lib/haptics'
import { move, project, rubberBand } from '../../lib/motion'
import { T } from '../shell/primitives'

export type SwipeAction = {
  label: string
  /** SF Symbol name. */
  icon: string
  destructive?: boolean
  /**
   * Run as soon as a short swipe opens the row, for a harmless, easily undone
   * action such as Mark as Read. Otherwise a short swipe only reveals the
   * button and a full swipe runs it.
   */
  runOnOpen?: boolean
  /** The row leaves the list, so a full swipe carries it off the side instead of putting it back. */
  removes?: boolean
  onPress: () => void
}

const ACTION_WIDTH = 78
const RED = { light: '#ff3b30', dark: '#ff453a' }
// Dark mode uses a grey button (iOS systemGray3), not a near-white one.
const DARK_GREY = '#48484a'

/** Only one row is open at a time. */
let closeOpenRow: (() => void) | null = null

/**
 * A list row with iOS-style swipe actions, like Mail. Swipe a little to
 * reveal the buttons, or all the way to run the first action on that side
 * (it stretches to fill the row and gives a haptic tap when the swipe
 * crosses the point of no return). An action marked `runOnOpen` runs as soon
 * as a short swipe opens the row. The first action sits at the outer edge.
 */
export function SwipeRow({
  leading = [],
  trailing = [],
  width: rowWidth,
  background,
  children,
}: {
  /** Revealed by swiping right. */
  leading?: SwipeAction[]
  /** Revealed by swiping left. */
  trailing?: SwipeAction[]
  /** The row's width, when it isn't as wide as the page. */
  width?: number
  /** Behind the row, when it isn't on the page itself. */
  background?: string
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  const contentWidth = useContentWidth()
  const width = rowWidth ?? contentWidth
  const full = width * 0.55
  const x = useSharedValue(0)
  const start = useSharedValue(0)
  const moved = useSharedValue(false)
  // The buttons exist only once a swipe has begun, so a long list carries nothing it may never show.
  const [swiped, setSwiped] = useState(false)
  const open = useRef(false)
  const close = useRef(() => {
    open.current = false
    x.set(move(0, 'settle'))
  })
  useEffect(() => {
    const mine = close.current
    return () => { if (closeOpenRow === mine) closeOpenRow = null }
  }, [])
  const leadingBase = leading.length * ACTION_WIDTH
  const trailingBase = trailing.length * ACTION_WIDTH

  const settleOpen = (isOpen: boolean) => {
    open.current = isOpen
    if (isOpen) closeOpenRow = close.current
  }
  const began = () => {
    setSwiped(true)
    if (closeOpenRow && closeOpenRow !== close.current) closeOpenRow()
    closeOpenRow = null
  }
  const run = (side: 'leading' | 'trailing', index: number, swiped: boolean) => {
    const action = (side === 'leading' ? leading : trailing)[index]
    if (!action) return
    open.current = false
    if (action.removes) {
      if (!swiped) hapticImpact()
      x.set(move(side === 'leading' ? width : -width, 'settle'))
      setTimeout(action.onPress, 130)
      // Taking it back, or a failure, brings the same row back where it was.
      setTimeout(() => x.set(0), 700)
      return
    }
    x.set(move(0, 'settle'))
    action.onPress()
  }
  const firm = () => hapticImpact(ImpactFeedbackStyle.Medium)
  const leadingRuns = Boolean(leading[0]?.runOnOpen)
  const trailingRuns = Boolean(trailing[0]?.runOnOpen)

  const pan = Gesture.Pan()
    .activeOffsetX(leading.length ? (trailing.length ? [-10, 10] : [-9999, 10]) : [-10, 9999])
    .failOffsetY([-12, 12])
    .onStart(() => {
      moved.set(true)
      start.set(x.get())
      scheduleOnRN(began)
    })
    .onUpdate((event) => {
      const next = start.get() + event.translationX
      x.set((next > 0 && !leadingBase) || (next < 0 && !trailingBase) ? rubberBand(next, width) : next)
    })
    .onEnd((event) => {
      const at = x.get()
      const side = at > 0 ? 'leading' : 'trailing'
      const base = at > 0 ? leadingBase : trailingBase
      const runs = at > 0 ? leadingRuns : trailingRuns
      const distance = Math.abs(at)
      if (!base) {
        x.set(move(0, 'settle', event.velocityX))
        return
      }
      if (distance >= full || (runs && distance >= 48)) {
        if (runs) scheduleOnRN(firm)
        scheduleOnRN(run, side, 0, true)
        return
      }
      const toward = Math.sign(at) * (at + project(event.velocityX) * 0.3)
      const opens = toward > base / 2
      x.set(move(opens ? Math.sign(at) * base : 0, 'settle', event.velocityX))
      scheduleOnRN(settleOpen, opens)
    })
  // The action takes hold the moment the swipe has gone far enough, and lets go again if the finger comes back.
  useAnimatedReaction(
    () => Math.abs(x.get()) >= full,
    (past, before) => {
      const runs = x.get() > 0 ? leadingRuns : trailingRuns
      if (!runs && before !== null && past !== before && Math.abs(x.get()) < width * 0.98) scheduleOnRN(firm)
    },
  )
  // Empty until it is swiped. See `lib/motion.ts`.
  const row = useAnimatedStyle(() => (moved.get() ? { transform: [{ translateX: x.get() }] } : {}))
  if (!leading.length && !trailing.length) return <>{children}</>
  return (
    <GestureDetector gesture={pan}>
      <View style={{ overflow: 'hidden' }}>
        {swiped && leading.length ? <Panel side="leading" actions={leading} x={x} full={full} onAction={(index) => run('leading', index, false)} /> : null}
        {swiped && trailing.length ? <Panel side="trailing" actions={trailing} x={x} full={full} onAction={(index) => run('trailing', index, false)} /> : null}
        <Animated.View
          style={[{ backgroundColor: background ?? (rowWidth ? theme.sidebarSurface : theme.background) }, row]}
          // A tap on a row that is swiped open closes it, like Mail.
          onStartShouldSetResponderCapture={() => open.current}
          onResponderRelease={() => { if (open.current) close.current() }}
        >
          {children}
        </Animated.View>
      </View>
    </GestureDetector>
  )
}

function Panel({ side, actions, x, full, onAction }: {
  side: 'leading' | 'trailing'
  actions: SwipeAction[]
  x: SharedValue<number>
  full: number
  onAction: (index: number) => void
}) {
  const base = actions.length * ACTION_WIDTH
  const sign = side === 'leading' ? 1 : -1
  const panel = useAnimatedStyle(() => ({ width: Math.max(0, x.get() * sign) }))
  return (
    <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, overflow: 'hidden' }, side === 'leading' ? { left: 0 } : { right: 0 }, panel]}>
      {actions.map((action, index) => (
        <ActionButton key={action.label} side={side} action={action} index={index} count={actions.length} base={base} x={x} full={full} onPress={() => onAction(index)} />
      ))}
    </Animated.View>
  )
}

function ActionButton({ side, action, index, count, base, x, full, onPress }: {
  side: 'leading' | 'trailing'
  action: SwipeAction
  index: number
  count: number
  base: number
  x: SharedValue<number>
  full: number
  onPress: () => void
}) {
  const { theme, isDark } = useTheme()
  const background = action.destructive ? (isDark ? RED.dark : RED.light) : isDark ? DARK_GREY : (theme.foreground as string)
  const foreground = action.destructive || isDark ? '#ffffff' : (theme.background as string)
  const first = index === 0
  // Past the point of no return the first button covers the others.
  const takeover = useSharedValue(0)
  useAnimatedReaction(
    () => Math.abs(x.get()) >= full,
    (past, before) => { if (past !== before && before !== null) takeover.set(move(past ? 1 : 0, 'shrink')) },
  )
  const place = useAnimatedStyle(() => {
    const shown = Math.abs(x.get())
    const slot = Math.max(ACTION_WIDTH, shown / count)
    const inset = Math.min(1, shown / base) * index * slot
    if (!first) return { width: slot, [side === 'leading' ? 'left' : 'right']: inset }
    return { width: interpolate(takeover.get(), [0, 1], [slot, Math.max(slot, shown)]), [side === 'leading' ? 'left' : 'right']: 0 }
  })
  const symbol = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(Math.abs(x.get()), [0, base], [0.6, 1], 'clamp') }],
    opacity: interpolate(Math.abs(x.get()), [0, base * 0.7], [0, 1], 'clamp'),
  }))
  return (
    <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, zIndex: first ? 2 : 1, backgroundColor: background }, place]}>
      <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={onPress} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[{ alignItems: 'center', gap: 4, width: ACTION_WIDTH }, symbol]}>
          <Image source={'sf:' + action.icon} style={{ width: 20, height: 20 }} contentFit="contain" tintColor={foreground} />
          <T numberOfLines={1} style={{ color: foreground, fontSize: 12, fontWeight: '600' }}>{action.label}</T>
        </Animated.View>
      </Pressable>
    </Animated.View>
  )
}
