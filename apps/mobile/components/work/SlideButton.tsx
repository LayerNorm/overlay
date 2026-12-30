import React, { useRef, useState } from 'react'
import { View } from 'react-native'
import { Image } from 'expo-image'
import { ImpactFeedbackStyle } from 'expo-haptics'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact } from '../../lib/haptics'
import { move, rubberBand } from '../../lib/motion'
import { cardInset } from '../chat/cards'
import { T } from '../shell/primitives'

const TRACK = 54
const HANDLE = 46
const INSET = 4
/** How far the handle has to travel, as a share of the track, to count. */
const COMMIT = 0.92

/**
 * Slide the handle to the end to say yes to something an agent wants to do. A page that can be swiped back has to turn
 * its full-width back swipe off while this shows. Letting go early springs the handle back.
 */
export function SlideButton({ label, busyLabel, accessibilityLabel, hint, disabled = false, onConfirm }: {
  /** Such as "Slide to approve". */
  label: string
  busyLabel: string
  /** A screen reader taps instead of sliding, so this names the action itself. */
  accessibilityLabel: string
  hint?: string
  disabled?: boolean
  /** False when it did not work, which puts the handle back. */
  onConfirm: () => Promise<boolean>
}) {
  const { theme, isDark } = useTheme()
  const offset = useSharedValue(0)
  const start = useSharedValue(0)
  const travel = useSharedValue(0)
  const [submitting, setSubmitting] = useState(false)
  const pending = useRef(false)
  const locked = disabled || submitting

  async function confirm() {
    if (locked || pending.current) return
    pending.current = true
    setSubmitting(true)
    offset.set(move(travel.get(), 'settle'))
    // Stays at the end until what it approved is gone from the page.
    if (!(await onConfirm())) {
      offset.set(move(0, 'settle'))
      pending.current = false
      setSubmitting(false)
    }
  }
  const firm = () => hapticImpact(ImpactFeedbackStyle.Medium)

  const pan = Gesture.Pan()
    .enabled(!locked)
    // Sideways within a few points; a mostly vertical drag still scrolls the page.
    .activeOffsetX([-6, 6])
    .failOffsetY([-12, 12])
    .shouldCancelWhenOutside(false)
    .onStart(() => start.set(offset.get()))
    .onUpdate((event) => {
      const next = start.get() + event.translationX
      offset.set(next > travel.get() ? travel.get() + rubberBand(next - travel.get(), 40) : Math.max(0, next))
    })
    .onEnd((event) => {
      if (travel.get() > 0 && offset.get() >= travel.get() * COMMIT) scheduleOnRN(confirm)
      else offset.set(move(0, 'settle', event.velocityX))
    })
    .onFinalize((_, success) => { if (!success) offset.set(move(0, 'settle')) })
  // A tap in the hand when it has gone far enough to count.
  useAnimatedReaction(
    () => travel.get() > 0 && offset.get() >= travel.get() * COMMIT,
    (past, before) => { if (past && before === false) scheduleOnRN(firm) },
  )
  const handle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }))
  const fill = useAnimatedStyle(() => ({ width: offset.get() + HANDLE + INSET * 2 }))

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={hint}
      accessibilityState={{ disabled: locked, busy: submitting }}
      onAccessibilityTap={() => void confirm()}
      onLayout={({ nativeEvent }) => travel.set(Math.max(0, nativeEvent.layout.width - HANDLE - INSET * 2))}
      style={{ height: TRACK, borderRadius: TRACK / 2, overflow: 'hidden', justifyContent: 'center', backgroundColor: cardInset(isDark), opacity: disabled ? 0.5 : 1 }}
    >
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: TRACK / 2, backgroundColor: isDark ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.07)' }, fill]} />
      <T style={{ textAlign: 'center', color: theme.muted, fontSize: 15.5, fontFamily: 'GeistMedium' }}>{submitting ? busyLabel : label}</T>
      <GestureDetector gesture={pan}>
        <Animated.View
          collapsable={false}
          hitSlop={8}
          style={[{
            position: 'absolute', left: INSET, width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2,
            alignItems: 'center', justifyContent: 'center', backgroundColor: isDark ? '#4b4b54' : '#0a0a0a',
          }, handle]}
        >
          <Image alt="" source={submitting ? 'sf:checkmark' : 'sf:chevron.right'} style={{ width: 16, height: 16 }} contentFit="contain" tintColor={isDark ? '#f5f5f5' : '#ffffff'} />
        </Animated.View>
      </GestureDetector>
    </View>
  )
}
