import React, { useEffect, useRef, useState } from 'react'
import { View, type TextStyle } from 'react-native'
import Animated from 'react-native-reanimated'
import { T } from '../shell/primitives'
import { ROLL_IN, ROLL_OUT } from './transitions'

/** Long enough to read a few words, so quick steps don't blur into each other. */
const MIN_SHOW_MS = 420

/** One line of text that rolls to the next as it changes, such as what an agent is doing now. */
export function RollingLine({ text, style }: { text: string; style?: TextStyle }) {
  const [shown, setShown] = useState(text)
  const since = useRef(0)
  useEffect(() => {
    if (text === shown) return
    const timer = setTimeout(() => {
      since.current = Date.now()
      setShown(text)
    }, Math.max(0, since.current + MIN_SHOW_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [shown, text])
  return (
    <View style={{ flexShrink: 1, overflow: 'hidden' }}>
      <Animated.View key={shown} entering={ROLL_IN} exiting={ROLL_OUT}>
        <T numberOfLines={1} style={style}>{shown}</T>
      </Animated.View>
    </View>
  )
}
