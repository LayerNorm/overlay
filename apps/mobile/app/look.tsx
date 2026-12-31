import React from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { Stack } from 'expo-router'
import { Host, Slider } from '@expo/ui/swift-ui'
import { tint } from '@expo/ui/swift-ui/modifiers'
import { agentBubbleColors } from '../lib/agentBubbleColors'
import { Bubble, PlainText, ReplyText } from '../components/chat/bubbles'
import { ColorThemes } from '../components/settings/ColorThemes'
import { T } from '../components/shell/primitives'
import { useChatTextSize } from '../hooks/useChatTextSize'
import { useTheme } from '../hooks/useTheme'
import { hapticSelect } from '../lib/haptics'
import { CHAT_TEXT_SIZE, updateMobilePreferences } from '../services/mobilePreferencesService'

/** How big messages are, with a small chat that changes as you slide. */
export default function LookPage(): React.ReactElement {
  const { theme, isDark } = useTheme()
  const size = useChatTextSize()
  const mine = agentBubbleColors({}, isDark)
  const setSize = (value: number) => {
    const next = Math.round(value)
    if (next === size) return
    hapticSelect()
    void updateMobilePreferences({ chatTextSize: next }).catch(() => Alert.alert('Not saved', 'Try again in a moment.'))
  }
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60 }}>
      <Stack.Screen options={{ title: 'Text size' }} />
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
