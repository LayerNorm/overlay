import React from 'react'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Host, Slider } from '@expo/ui/swift-ui'
import { tint } from '@expo/ui/swift-ui/modifiers'
import { agentBubbleColors } from '../lib/agentBubbleColors'
import { Bubble, PlainText, ReplyText } from '../components/chat/bubbles'
import { ColorThemes } from '../components/settings/ColorThemes'
import { T } from '../components/shell/primitives'
import { useChatTextSize } from '../hooks/useChatTextSize'
import { useTheme } from '../hooks/useTheme'
import { hapticSelect } from '../lib/haptics'
import { CHAT_TEXT_SIZE, updateMobilePreferences, type AppearanceMode } from '../services/mobilePreferencesService'

const LOOKS: readonly { mode: AppearanceMode; symbol: string; label: string }[] = [
  { mode: 'auto', symbol: 'circle.lefthalf.filled', label: 'Automatic' },
  { mode: 'light', symbol: 'sun.max', label: 'Light' },
  { mode: 'dark', symbol: 'moon', label: 'Dark' },
]

/** Light or dark, and how big messages are, with a small chat that changes as you choose. */
export default function LookPage(): React.ReactElement {
  const { theme, isDark, appearanceMode, setAppearanceMode } = useTheme()
  const size = useChatTextSize()
  const mine = agentBubbleColors({}, isDark)
  const failed = () => Alert.alert('Not saved', 'Try again in a moment.')
  const setSize = (value: number) => {
    const next = Math.round(value)
    if (next === size) return
    hapticSelect()
    void updateMobilePreferences({ chatTextSize: next }).catch(failed)
  }
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60 }}>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 10 }}>
        {LOOKS.map(({ mode, symbol, label }) => {
          const on = mode === appearanceMode
          return (
            <Pressable
              key={mode}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={label}
              onPress={() => { hapticSelect(); void setAppearanceMode(mode).catch(failed) }}
              style={{ flex: 1, height: 96, borderRadius: 20, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: theme.surfaceSubtle, borderWidth: 2, borderColor: on ? theme.foreground : 'transparent' }}
            >
              <Image alt="" source={`sf:${symbol}`} style={{ width: 24, height: 24 }} contentFit="contain" tintColor={theme.foreground as string} />
              <T style={{ color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>{label}</T>
            </Pressable>
          )
        })}
      </View>
      <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, fontFamily: 'GeistMedium', paddingHorizontal: 16, paddingTop: 26, paddingBottom: 8 }}>Text size</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: 18, borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
        <T style={{ color: theme.foreground, fontSize: 14 }}>A</T>
        <Host style={{ flex: 1, height: 40 }} colorScheme={isDark ? 'dark' : 'light'}>
          <Slider value={size} min={CHAT_TEXT_SIZE.min} max={CHAT_TEXT_SIZE.max} step={1} onValueChange={setSize} modifiers={[tint(isDark ? '#8E8E93' : (theme.foreground as string))]} />
        </Host>
        <T style={{ color: theme.foreground, fontSize: 24 }}>A</T>
      </View>
      <View style={{ paddingTop: 26 }}><ColorThemes /></View>
      <View style={{ paddingTop: 26, gap: 12 }}>
        <Bubble mine background={mine.background}><PlainText text="What’s on today?" color={mine.text} /></Bubble>
        <Bubble flush background={isDark ? '#1c1c20' : theme.surfaceSubtle}><ReplyText text="Just the dentist at 1:30. You’re free after 3." theme={theme} dark={isDark} /></Bubble>
      </View>
    </ScrollView>
  )
}
