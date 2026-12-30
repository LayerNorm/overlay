import React from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'
import { T } from '../shell/primitives'

/** What can be done with the chosen rows, side by side at the bottom of the page. `title` says how many are chosen. */
export function SelectBar({ title, children }: { title?: string; children: React.ReactNode }) {
  const { theme } = useTheme()
  const { bottom } = useSafeAreaInsets()
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, gap: 12, paddingHorizontal: 16, paddingTop: 12, paddingBottom: bottom > 40 ? bottom + 12 : Math.max(16, bottom), backgroundColor: theme.background }}>
      {title ? <T accessibilityLiveRegion="polite" style={{ color: theme.muted, fontSize: 14, textAlign: 'center' }}>{title}</T> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {React.Children.toArray(children).map((child, index) => <View key={index} style={{ flex: 1 }}>{child}</View>)}
      </View>
    </View>
  )
}
