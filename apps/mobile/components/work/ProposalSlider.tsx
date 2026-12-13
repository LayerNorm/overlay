import React, { useRef, useState } from 'react'
import { Animated, Text, View } from 'react-native'
import { ArrowRight } from 'lucide-react-native'
import { useTheme } from '../../hooks/useTheme'

/** Capture touches on the handle before the SwiftUI form starts scrolling. */
export function ProposalSlider({ disabled, onApprove }: {
  disabled: boolean
  onApprove: () => Promise<boolean>
}) {
  const { theme } = useTheme()
  const [offset] = useState(() => new Animated.Value(0))
  const [travel, setTravel] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const pending = useRef(false)
  const start = useRef(0)
  const locked = disabled || submitting
  async function approve() {
    if (locked || pending.current) return
    pending.current = true
    setSubmitting(true)
    offset.setValue(travel)
    // Stay locked until the subscription replaces the proposed task.
    if (!(await onApprove())) {
      offset.setValue(0)
      pending.current = false
      setSubmitting(false)
    }
  }
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel="Approve proposal"
      accessibilityHint="Moves this task to Todo for the assignee to start"
      accessibilityState={{ disabled: locked, busy: submitting }}
      onAccessibilityTap={() => void approve()}
      onLayout={({ nativeEvent }) => setTravel(nativeEvent.layout.width - 52)}
      style={{ height: 52, borderRadius: 26, backgroundColor: theme.surfaceMuted, justifyContent: 'center' }}
    >
      <Text style={{ textAlign: 'center', color: theme.foreground, fontSize: 15, fontWeight: '600' }}>
        {submitting ? 'Approving…' : 'Slide to approve'}
      </Text>
      <Animated.View
        collapsable={false}
        onStartShouldSetResponder={() => !locked && travel > 0}
        onResponderGrant={(event) => { start.current = event.nativeEvent.pageX }}
        onResponderMove={(event) => {
          offset.setValue(Math.min(travel, Math.max(0, event.nativeEvent.pageX - start.current)))
        }}
        onResponderTerminate={() => offset.setValue(0)}
        onResponderRelease={(event) => {
          const dx = event.nativeEvent.pageX - start.current
          if (travel > 0 && dx >= travel * 0.92) void approve()
          else offset.setValue(0)
        }}
        style={{
          position: 'absolute', left: 4, width: 44, height: 44, borderRadius: 22,
          alignItems: 'center', justifyContent: 'center', backgroundColor: theme.foreground,
          transform: [{ translateX: offset }],
        }}
      >
        <ArrowRight size={22} color={theme.background} />
      </Animated.View>
    </View>
  )
}
