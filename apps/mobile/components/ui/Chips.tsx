import React from 'react'
import { Pressable, ScrollView } from 'react-native'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'

/** A row of filters that scrolls sideways. `gutter` is the page's side padding, which the row runs through. */
export function Chips<V extends string>({ options, value, onChange, gutter = 16 }: {
  options: ReadonlyArray<{ value: V; label: string; count?: number }>
  value: V
  onChange: (value: V) => void
  gutter?: number
}) {
  const { theme } = useTheme()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -gutter, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ paddingHorizontal: gutter, gap: 8 }}>
      {options.map(option => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={option.count === undefined ? option.label : `${option.label}, ${option.count}`}
            accessibilityState={{ selected }}
            onPress={() => { hapticSelect(); onChange(option.value) }}
            style={({ pressed }) => ({ height: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 18, backgroundColor: selected ? theme.foreground : theme.surfaceSubtle, opacity: pressed ? 0.6 : 1 })}
          >
            <T style={{ color: selected ? theme.background : theme.foreground, fontSize: 15, lineHeight: 20, fontFamily: 'GeistMedium' }}>{option.label}</T>
            {option.count === undefined ? null : <T style={{ color: selected ? theme.background : theme.muted, fontSize: 14, lineHeight: 20, opacity: selected ? 0.7 : 1 }}>{String(option.count)}</T>}
          </Pressable>
        )
      })}
    </ScrollView>
  )
}
