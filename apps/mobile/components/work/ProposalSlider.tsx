import React, { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { ArrowRight } from 'lucide-react-native'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact } from '../../lib/haptics'

const TRACK = 52
const HANDLE = 44
const INSET = 4
/** How far the handle has to travel, as a share of the track, to approve. */
const COMMIT = 0.9
const SPRING = { damping: 20, stiffness: 260 }

/**
 * Slide the handle to the end to approve an agent's proposal. The drag is a
 * native pan, not the JS responder, so it wins over the Form's scroll; the
 * task screen also turns its full-width back swipe off while a proposal is
 * shown (WorkDetailView). Letting go early springs the handle back.
 */
export function ProposalSlider({ disabled, onApprove }: {
  disabled: boolean
  onApprove: () => Promise<boolean>
}) {
  const { theme } = useTheme()
  const reduceMotion = useReducedMotion()
  const offset = useSharedValue(0)
  const [travel, setTravel] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const pending = useRef(false)
  const locked = disabled || submitting

  async function approve() {
    if (locked || pending.current) return
    pending.current = true
    setSubmitting(true)
    hapticImpact()
    offset.value = travel
    // Stay at the end until the subscription replaces the proposed task.
    if (!(await onApprove())) {
      offset.value = reduceMotion ? 0 : withSpring(0, SPRING)
      pending.current = false
      setSubmitting(false)
    }
  }

  const pan = Gesture.Pan()
    .enabled(!locked && travel > 0)
    // Horizontal within a few points; a mostly vertical drag fails the pan so
    // the Form still scrolls.
    .activeOffsetX([-6, 6])
    .failOffsetY([-12, 12])
    .shouldCancelWhenOutside(false)
    .onUpdate((event) => {
      offset.value = Math.min(travel, Math.max(0, event.translationX))
    })
    .onEnd(() => {
      if (offset.value >= travel * COMMIT) {
        offset.value = travel
        scheduleOnRN(approve)
      } else {
        offset.value = reduceMotion ? 0 : withSpring(0, SPRING)
      }
    })
  const handleStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }))

  return (
    <GestureHandlerRootView style={{ flex: 0 }}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel="Approve proposal"
        accessibilityHint="Moves this task to Todo for the assignee to start"
        accessibilityState={{ disabled: locked, busy: submitting }}
        onAccessibilityTap={() => void approve()}
        onLayout={({ nativeEvent }) => setTravel(Math.max(0, nativeEvent.layout.width - HANDLE - INSET * 2))}
        style={{ height: TRACK, borderRadius: TRACK / 2, backgroundColor: theme.surfaceMuted, justifyContent: 'center' }}
      >
        <Text style={{ textAlign: 'center', color: theme.foreground, fontSize: 15, fontWeight: '600' }}>
          {submitting ? 'Approving…' : 'Slide to approve'}
        </Text>
        <GestureDetector gesture={pan}>
          <Animated.View
            collapsable={false}
            hitSlop={8}
            style={[
              {
                position: 'absolute', left: INSET, width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2,
                alignItems: 'center', justifyContent: 'center', backgroundColor: theme.foreground,
              },
              handleStyle,
            ]}
          >
            <ArrowRight size={22} color={theme.background} />
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureHandlerRootView>
  )
}
