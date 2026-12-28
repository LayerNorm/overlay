import React from 'react'
import { LinearGradient } from 'expo-linear-gradient'
import { useTheme } from '../../hooks/useTheme'

const HEIGHT = 40

/** Lets a conversation fade out under its header, as on the web, instead of being cut off in a straight line. */
export function TopFade(): React.ReactElement {
  const { theme } = useTheme()
  const color = theme.background
  // Fades to the same color at no opacity: plain `transparent` is black, which leaves a gray band on a light page.
  const clear = /^#[0-9a-f]{6}$/i.test(color) ? `${color}00` : 'transparent'
  return <LinearGradient pointerEvents="none" colors={[color, clear]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: HEIGHT }} />
}
