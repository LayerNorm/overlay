import React from 'react'
import { Pressable, View } from 'react-native'
import type { Theme } from '../../constants/theme'
import { T } from '../shell/primitives'

export type MentionRow = { id: string; name: string; detail: string; avatar: React.ReactNode; onPick: () => void }

/** Who matches the `@name` being typed, above the composer. */
export function MentionList({ rows, theme }: { rows: readonly MentionRow[]; theme: Theme }) {
  if (!rows.length) return null
  return (
    <View
      accessibilityRole="menu"
      style={{ marginHorizontal: 14, marginBottom: 4, paddingVertical: 6, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceElevated, borderWidth: 1, borderColor: theme.border }}
    >
      {rows.map((row) => (
        <Pressable
          key={row.id}
          accessibilityRole="menuitem"
          accessibilityLabel={`${row.name}, ${row.detail}`}
          onPress={row.onPick}
          style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 14, opacity: pressed ? 0.6 : 1 })}
        >
          {row.avatar}
          <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16 }}>{row.name}</T>
          <T style={{ color: theme.muted, fontSize: 13 }}>{row.detail}</T>
        </Pressable>
      ))}
    </View>
  )
}
