import React, { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { move } from '../../lib/motion'

/** Opens and closes by growing, so what is below moves with it. Closed content isn't mounted. */
export function Fold({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [mounted, setMounted] = useState(open)
  const [settled, setSettled] = useState(open)
  const [height, setHeight] = useState(0)
  const amount = useSharedValue(open ? 1 : 0)
  if (open && !mounted) setMounted(true)
  // While it moves, the box has a set height and the content keeps its own. At rest the box takes the content's height.
  // The same views stay in place throughout: rebuilding them would drop the content's state and flash its text.
  if (!open && settled) setSettled(false)
  useEffect(() => {
    if (!mounted || (open && !height)) return
    amount.set(move(open ? 1 : 0, 'glide', 0, (finished) => {
      'worklet'
      if (!finished) return
      if (open) scheduleOnRN(setSettled, true)
      else scheduleOnRN(setMounted, false)
    }))
  }, [amount, height, mounted, open])
  const box = useAnimatedStyle(() => (settled
    ? { height: 'auto' as const, opacity: 1 }
    : { height: height * Math.max(0, amount.get()), opacity: amount.get() }), [height, settled])
  if (!mounted) return null
  return (
    <Animated.View style={[{ overflow: settled ? 'visible' : 'hidden' }, box]}>
      <View style={styles.content} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>{children}</View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  content: { flexShrink: 0 },
})
