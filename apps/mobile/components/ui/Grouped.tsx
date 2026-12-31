import React from 'react'
import { Pressable, StyleSheet, Switch, View } from 'react-native'
import { Image } from 'expo-image'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'

/** Rows in one rounded gray card, with a hairline between them that starts where the words do. */
export function Group({ label, hint, inset = 50, children }: {
  label?: string
  /** One plain line under the card. */
  hint?: string
  /** Where the hairline starts. */
  inset?: number
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  const rows = React.Children.toArray(children)
  if (!rows.length) return null
  return (
    <View>
      {label ? <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 16, paddingBottom: 8 }}>{label}</T> : null}
      <View style={{ borderRadius: 20, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.surfaceSubtle }}>
        {rows.map((row, index) => (
          // By its own key: a field after a list must stay the same field when the list grows.
          <React.Fragment key={React.isValidElement(row) ? row.key : index}>
            {index ? <View style={{ height: StyleSheet.hairlineWidth, marginLeft: inset, backgroundColor: theme.border }} /> : null}
            {row}
          </React.Fragment>
        ))}
      </View>
      {hint ? <Hint>{hint}</Hint> : null}
    </View>
  )
}

/** A quiet line of help. */
export function Hint({ children }: { children: string }) {
  const { theme } = useTheme()
  return <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingTop: 8 }}>{children}</T>
}

/** One row of a `Group`: a symbol or picture, a name, and what it is set to. */
export function GroupRow({ symbol, picture, title, detail, value, chosen = false, chevron, on, onToggle, destructive = false, disabled = false, onPress }: {
  /** SF symbol. */
  symbol?: string
  /** Shown instead of a symbol. */
  picture?: React.ReactNode
  title: string
  detail?: string
  value?: string
  /** A check at the end, for the current choice. */
  chosen?: boolean
  /** An arrow at the end. On by default for a row that opens something. */
  chevron?: boolean
  /** Set for a switch. */
  on?: boolean
  onToggle?: (on: boolean) => void
  destructive?: boolean
  disabled?: boolean
  onPress?: () => void
}) {
  const { theme, isDark } = useTheme()
  const toggles = on !== undefined
  const color = destructive ? (isDark ? '#f87171' : '#dc2626') : theme.foreground
  const flip = () => { hapticSelect(); onToggle?.(!on) }
  const press = toggles ? flip : onPress
  return (
    <Pressable
      accessible
      accessibilityRole={toggles ? 'switch' : press ? 'button' : 'text'}
      accessibilityLabel={[title, detail, value].filter(Boolean).join(', ')}
      accessibilityState={{ disabled, ...(toggles ? { checked: on } : {}), ...(chosen ? { selected: true } : {}) }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => ({
        minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 10,
        backgroundColor: pressed && press && !toggles ? theme.border : 'transparent', opacity: disabled ? 0.45 : 1,
      })}
    >
      {picture ?? (symbol ? <Image alt="" source={`sf:${symbol}`} style={{ width: 20, height: 20 }} contentFit="contain" tintColor={color as string} /> : null)}
      <View style={{ flex: 1, minWidth: 0 }}>
        <T numberOfLines={2} style={{ color, fontSize: 16.5, lineHeight: 22 }}>{title}</T>
        {detail ? <T numberOfLines={2} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{detail}</T> : null}
      </View>
      {value ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: 16, lineHeight: 22, maxWidth: '48%' }}>{value}</T> : null}
      {chosen ? <Image alt="" source="sf:checkmark" style={{ width: 15, height: 15 }} contentFit="contain" tintColor={theme.foreground as string} /> : null}
      {toggles ? (
        <View pointerEvents="none"><Switch value={on} trackColor={{ true: isDark ? '#8E8E93' : (theme.foreground as string) }} /></View>
      ) : (chevron ?? Boolean(onPress && !chosen && !destructive)) ? (
        <Image alt="" source="sf:chevron.right" style={{ width: 8, height: 13 }} contentFit="contain" tintColor={theme.mutedLight as string} />
      ) : null}
    </Pressable>
  )
}
