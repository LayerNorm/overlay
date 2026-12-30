import React from 'react'
import { View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'

/** How far something has got, as a thin line. */
export function ProgressLine({ label, done, total }: { label: string; done: number; total: number }) {
  const { theme } = useTheme()
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(done / total * 100) }} style={{ height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: theme.border }}>
      <View style={{ height: 4, borderRadius: 2, width: `${Math.min(100, Math.max(2, done / total * 100))}%`, backgroundColor: theme.foreground }} />
    </View>
  )
}
