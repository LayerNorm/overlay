import React from 'react'
import { View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'

/** How much of the whole, as a thin bar. */
export function ShareBar({ percent }: { percent: number }) {
  const { theme } = useTheme()
  const width = Math.max(0, Math.min(100, percent))
  return (
    <View accessible={false} style={{ height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: theme.border }}>
      <View style={{ width: `${width}%`, height: 6, borderRadius: 3, backgroundColor: theme.foreground }} />
    </View>
  )
}
