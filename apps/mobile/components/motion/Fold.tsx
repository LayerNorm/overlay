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
  // While it moves, the content floats so its own height can be measured. At rest it is laid out normally again.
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
  const box = useAnimatedStyle(() => ({ height: height * Math.max(0, amount.get()), opacity: amount.get() }))
  if (!mounted) return null
  if (settled) return <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>{children}</View>
  return (
    <Animated.View style={[styles.clip, box]}>
      <View style={styles.measure} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>{children}</View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  measure: { position: 'absolute', top: 0, left: 0, right: 0 },
})
