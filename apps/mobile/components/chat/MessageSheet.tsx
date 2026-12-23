import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'
import { SheetModal } from '../ui/SheetModal'

const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀']
const MORE_REACTIONS = ['✅', '🙏', '⭐', '🔥', '👏', '😊', '😮', '😢', '🤔', '💯', '🙌', '👋', '🚀', '💡', '☕️', '👎', '❌', '⏰']

/** Inside a tab the bottom inset also counts the tab bar, which the sheet covers. */
const HOME_BAR = 34

export type SheetAction = {
  label: string
  /** SF symbol. */
  icon: string
  destructive?: boolean
  onPress: () => void
}

/**
 * What you can do with a message, opened by holding it: reactions along the top and plain, large rows below. An action
 * runs once the sheet starts to leave, so a page it opens never fights the sheet.
 */
export function MessageSheet({ visible, title, onClose, onReact, groups }: {
  visible: boolean
  /** Whose row this is, when it was held in a list. */
  title?: string
  onClose: () => void
  onReact?: (emoji: string) => void
  groups: readonly (readonly SheetAction[])[]
}) {
  const { theme, isDark } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const [more, setMore] = useState(false)
  const leave = (run: () => void) => {
    hapticSelect()
    setMore(false)
    onClose()
    run()
  }
  const emoji = (value: string) => (
    <Pressable
      key={value}
      accessibilityRole="button"
      accessibilityLabel={`React with ${value}`}
      onPress={() => leave(() => onReact?.(value))}
      style={({ pressed }) => ({
        width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
        backgroundColor: theme.surfaceSubtle, transform: [{ scale: pressed ? 1.12 : 1 }],
      })}
    >
      <T style={{ fontSize: 24, lineHeight: 30 }}>{value}</T>
    </Pressable>
  )
  return (
    <SheetModal visible={visible} onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={() => leave(() => undefined)} />
      <View style={{ marginHorizontal: 6, marginBottom: 6, borderRadius: 40, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#141417' : theme.background }}>
        <View style={{ alignSelf: 'center', marginTop: 7, width: 38, height: 5, borderRadius: 3, backgroundColor: theme.mutedLight, opacity: 0.5 }} />
        <ScrollView bounces={false} contentContainerStyle={{ padding: 16, paddingTop: 20, paddingBottom: Math.max(20, Math.min(bottom, HOME_BAR)), gap: 12 }}>
          {title ? <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 17, fontFamily: 'GeistSemibold', textAlign: 'center', paddingHorizontal: 20, paddingBottom: 4 }}>{title}</T> : null}
          {onReact ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, paddingBottom: 4 }}>
              {(more ? [...REACTIONS, ...MORE_REACTIONS] : REACTIONS).map(emoji)}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={more ? 'Fewer reactions' : 'More reactions'}
                onPress={() => { hapticSelect(); setMore(!more) }}
                style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}
              >
                <Image alt="" source={`sf:${more ? 'chevron.up' : 'plus'}`} style={{ width: 18, height: 18 }} contentFit="contain" tintColor={theme.muted as string} />
              </Pressable>
            </View>
          ) : null}
          {groups.filter((group) => group.length).map((group, index) => (
            <View key={index} style={{ borderRadius: 20, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.surfaceSubtle }}>
              {group.map((action, position) => {
                const color = action.destructive ? (isDark ? '#f87171' : '#dc2626') : theme.foreground
                return (
                  <React.Fragment key={action.label}>
                    {position ? <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 50, backgroundColor: theme.border }} /> : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={action.label}
                      onPress={() => leave(action.onPress)}
                      style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, backgroundColor: pressed ? theme.border : 'transparent' })}
                    >
                      <Image alt="" source={`sf:${action.icon}`} style={{ width: 20, height: 20 }} contentFit="contain" tintColor={color as string} />
                      <T style={{ color, fontSize: 16 }}>{action.label}</T>
                    </Pressable>
                  </React.Fragment>
                )
              })}
            </View>
          ))}
        </ScrollView>
      </View>
    </SheetModal>
  )
}
