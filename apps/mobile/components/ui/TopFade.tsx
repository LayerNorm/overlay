import React from 'react'
import { LinearGradient } from 'expo-linear-gradient'
import { useTheme } from '../../hooks/useTheme'

const HEIGHT = 40
/** No taller than the space under the newest message, so nothing fades while it rests at the end. */
const BOTTOM_HEIGHT = 18

// Fades to the same color at no opacity: plain `transparent` is black, which leaves a gray band on a light page.
const clearOf = (color: string) => /^#[0-9a-f]{6}$/i.test(color) ? `${color}00` as const : 'transparent'

/** Lets a conversation fade out under its header, as on the web, instead of being cut off in a straight line. */
export function TopFade(): React.ReactElement {
  const color = useTheme().theme.background
  return <LinearGradient pointerEvents="none" colors={[color, clearOf(color)]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: HEIGHT }} />
}

/** The same above the message bar. */
export function BottomFade(): React.ReactElement {
  const color = useTheme().theme.background
  return <LinearGradient pointerEvents="none" colors={[clearOf(color), color]} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: BOTTOM_HEIGHT }} />
}
