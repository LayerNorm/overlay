import React from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'

/** What can be done with the chosen rows, side by side at the bottom of the page. */
export function SelectBar({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme()
  const { bottom } = useSafeAreaInsets()
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(16, bottom), backgroundColor: theme.background }}>
      {React.Children.toArray(children).map((child, index) => <View key={index} style={{ flex: 1 }}>{child}</View>)}
    </View>
  )
}
