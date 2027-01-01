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
  // The box takes the content's measured height, moving or at rest. The content floats, because inside a closed box it
  // would measure as 0. The same views stay in place throughout: rebuilding them would flash their old text.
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
  const box = useAnimatedStyle(() => {
    const shown = Math.max(0, amount.get())
    // Open from the start and not measured yet: let the content set the height.
    return height || !shown ? { height: height * shown, opacity: shown } : { opacity: shown }
  }, [height])
  if (!mounted) return null
  return (
    <Animated.View style={[{ overflow: settled ? 'visible' : 'hidden' }, box]}>
      <View style={height || !settled ? styles.floating : undefined} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>{children}</View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  floating: { position: 'absolute', top: 0, left: 0, right: 0 },
})
