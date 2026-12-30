import React, { useEffect, useRef, useState } from 'react'
import { View, type TextStyle } from 'react-native'
import Animated from 'react-native-reanimated'
import { T } from '../shell/primitives'
import { ROLL_IN, ROLL_OUT } from './transitions'

/** Long enough to read a few words, so quick steps don't blur into each other. */
const MIN_SHOW_MS = 420

/**
 * One line of text that rolls to the next as it changes, such as what an agent is doing now. While it is `quiet`, new
 * text is simply there, so a list doesn't roll as it loads.
 */
export function RollingLine({ text, quiet = false, style }: { text: string; quiet?: boolean; style?: TextStyle }) {
  const [line, setLine] = useState({ shown: text, rolls: 0, quiet })
  const since = useRef(0)
  // The words that end the work still roll in.
  if ((quiet && line.quiet && text !== line.shown) || (text === line.shown && quiet !== line.quiet)) setLine({ ...line, shown: text, quiet })
  useEffect(() => {
    if (text === line.shown) return
    const timer = setTimeout(() => {
      since.current = Date.now()
      setLine((before) => ({ shown: text, rolls: before.rolls + 1, quiet }))
    }, Math.max(0, since.current + MIN_SHOW_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [line.shown, quiet, text])
  return (
    <View style={{ flexShrink: 1, overflow: 'hidden' }}>
      <Animated.View key={line.rolls} entering={line.rolls ? ROLL_IN : undefined} exiting={ROLL_OUT}>
        <T numberOfLines={1} style={style}>{line.shown}</T>
      </Animated.View>
    </View>
  )
}
