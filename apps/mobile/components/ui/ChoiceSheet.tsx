import React from 'react'
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'
import { T } from '../shell/primitives'
import { SheetModal } from './SheetModal'

/** A floating sheet with a title, for one short choice. */
export function ChoiceSheet({ visible, title, hint, onClose, children }: {
  visible: boolean
  title: string
  hint?: string
  onClose: () => void
  children: React.ReactNode
}) {
  const { theme, isDark } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal visible={visible} onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
      <View style={{ maxHeight: height * 0.8, marginHorizontal: 6, marginBottom: 6, borderRadius: 40, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#141417' : theme.background }}>
        <View style={{ alignSelf: 'center', marginTop: 7, width: 38, height: 5, borderRadius: 3, backgroundColor: theme.mutedLight, opacity: 0.5 }} />
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 19, lineHeight: 25, fontFamily: 'GeistSemibold', paddingHorizontal: 28, paddingTop: 18, paddingBottom: hint ? 4 : 12 }}>{title}</T>
        {hint ? <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21, paddingHorizontal: 28, paddingBottom: 14 }}>{hint}</T> : null}
        <ScrollView bounces={false} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: Math.max(20, Math.min(bottom, 34)), gap: 16 }}>{children}</ScrollView>
      </View>
    </SheetModal>
  )
}
