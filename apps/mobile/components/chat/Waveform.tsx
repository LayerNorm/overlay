import React, { useEffect, useState } from 'react'
import { View, type LayoutChangeEvent } from 'react-native'
import Animated, { useAnimatedStyle, useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated'

const BAR = 3
const GAP = 3
const HEIGHT = 26
/** How often a new bar comes in at the right. */
const STEP_MS = 62

/** The sound of your voice while you speak: each new bar comes in at the right and moves left. */
export function Waveform({ level, color }: { level: SharedValue<number>; color: string }) {
  const [count, setCount] = useState(0)
  const bars = useSharedValue<number[]>([])
  const since = useSharedValue(0)
  useEffect(() => { bars.set(Array.from({ length: count }, () => 0)) }, [bars, count])
  useFrameCallback((frame) => {
    'worklet'
    if (frame.timestamp - since.get() < STEP_MS) return
    since.set(frame.timestamp)
    const last = bars.get()
    if (!last.length) return
    // Falls back more slowly than it rises, so words read as shapes instead of flicker.
    const next = Math.max(level.get(), (last[last.length - 1] ?? 0) * 0.55)
    bars.set([...last.slice(1), next])
  })
  return (
    <View
      accessible={false}
      onLayout={(event: LayoutChangeEvent) => setCount(Math.floor(event.nativeEvent.layout.width / (BAR + GAP)))}
      style={{ flex: 1, height: HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: GAP, overflow: 'hidden' }}
    >
      {Array.from({ length: count }, (_, index) => <Bar key={index} index={index} bars={bars} color={color} />)}
    </View>
  )
}

function Bar({ index, bars, color }: { index: number; bars: SharedValue<number[]>; color: string }) {
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.12 + 0.88 * (bars.get()[index] ?? 0) }] }))
  return <Animated.View style={[{ width: BAR, height: HEIGHT, borderRadius: 2, backgroundColor: color }, style]} />
}
