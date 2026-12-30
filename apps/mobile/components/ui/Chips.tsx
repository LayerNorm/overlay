import React, { useRef } from 'react'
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
  // A row that starts on a filter further along scrolls to it once, so the choice is never out of sight.
  const row = useRef<ScrollView>(null)
  const sizes = useRef<{ view?: number; content?: number; chip?: { x: number; width: number }; shown?: boolean }>({})
  const reveal = (next: Omit<typeof sizes.current, 'shown'>) => {
    const { view, content, chip, shown } = Object.assign(sizes.current, next)
    if (shown || !view || !content || !chip) return
    sizes.current.shown = true
    if (chip.x + chip.width + gutter > view) row.current?.scrollTo({ x: Math.min(chip.x + (chip.width - view) / 2, content - view), animated: false })
  }
  return (
    <ScrollView ref={row} onLayout={event => reveal({ view: event.nativeEvent.layout.width })} onContentSizeChange={content => reveal({ content })} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -gutter, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ paddingHorizontal: gutter, gap: 8 }}>
      {options.map(option => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            onLayout={selected ? event => reveal({ chip: event.nativeEvent.layout }) : undefined}
            accessibilityRole="button"
            accessibilityLabel={option.count === undefined ? option.label : `${option.label}, ${option.count}`}
            accessibilityState={{ selected }}
            onPress={() => { hapticSelect(); onChange(option.value) }}
            style={({ pressed }) => ({ height: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 18, backgroundColor: selected ? theme.mainButton : theme.surfaceSubtle, opacity: pressed ? 0.6 : 1 })}
          >
            <T style={{ color: selected ? theme.mainButtonText : theme.foreground, fontSize: 15, lineHeight: 20, fontFamily: 'GeistMedium' }}>{option.label}</T>
            {option.count === undefined ? null : <T style={{ color: selected ? theme.mainButtonText : theme.muted, fontSize: 14, lineHeight: 20, opacity: selected ? 0.7 : 1 }}>{String(option.count)}</T>}
          </Pressable>
        )
      })}
    </ScrollView>
  )
}
