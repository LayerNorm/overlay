import React from 'react'
import { Linking, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { PillButton } from '../creatures/PillButton'
import { OverlayMark } from './Brand'
import { T } from './primitives'

const SECTIONS = [
  {
    title: 'What is sent',
    body: 'Your messages, the photos and files you attach, and anything an agent reads to do its work, such as your notes, memories, files and connected apps.',
  },
  {
    title: 'Who gets it',
    body: 'The company behind the model you or your agent uses: OpenAI, Anthropic, Google, xAI, DeepSeek, Moonshot AI, Z.ai, Alibaba, MiniMax, NVIDIA, ByteDance, Kling AI, or another company named beside the model you pick. Groq turns your voice into text. Requests may pass through Vercel or OpenRouter, which connect Overlay to them.',
  },
  {
    title: 'Why',
    body: 'Only to answer you and do the work you ask for.',
  },
]

/** Asks before anything is shared with outside AI providers. Overlay can't work without them, so the other choice is to sign out. */
export function AiConsentScreen({ onAgree, onSignOut, error }: {
  onAgree: () => void
  onSignOut: () => void
  error?: string | null
}): React.ReactElement {
  const { theme } = useTheme()
  const insets = useSafeAreaInsets()
  const link = (path: string) => () => void Linking.openURL(`${AUTH_BASE_URL}${path}`)
  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom + 8 }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <View style={{ width: '100%', maxWidth: 480, gap: 24 }}>
          <View style={{ alignItems: 'center', gap: 20 }}>
            <OverlayMark size={64} color={theme.foreground} />
            <T accessibilityRole="header" style={{ fontSize: 28, lineHeight: 34, fontWeight: '600', letterSpacing: -0.6, textAlign: 'center', color: theme.foreground }}>
              Share data with AI providers?
            </T>
            <T style={{ fontSize: 16, lineHeight: 23, textAlign: 'center', color: theme.muted }}>
              Overlay uses AI models run by other companies. We need your permission to send them your data.
            </T>
          </View>
          <View style={{ borderRadius: 18, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, padding: 18, gap: 16 }}>
            {SECTIONS.map((section) => (
              <View key={section.title} style={{ gap: 3 }}>
                <T style={{ fontSize: 15, fontWeight: '600', color: theme.foreground }}>{section.title}</T>
                <T style={{ fontSize: 15, lineHeight: 21, color: theme.muted }}>{section.body}</T>
              </View>
            ))}
          </View>
          <Text style={{ fontFamily: 'Geist', fontSize: 13, lineHeight: 19, textAlign: 'center', color: theme.muted }}>
            Read the{' '}
            <Text accessibilityRole="link" style={{ textDecorationLine: 'underline' }} onPress={link('/privacy')}>Privacy Policy</Text>
            {' '}and the{' '}
            <Text accessibilityRole="link" style={{ textDecorationLine: 'underline' }} onPress={link('/subprocessors')}>list of providers</Text>.
          </Text>
        </View>
      </ScrollView>
      <View style={{ width: '100%', maxWidth: 528, alignSelf: 'center', paddingHorizontal: 24, gap: 6 }}>
        {error ? <T accessibilityRole="alert" style={{ textAlign: 'center', color: theme.muted }}>{error}</T> : null}
        <PillButton label="Allow and continue" onPress={onAgree} />
        <PillButton label="Don’t allow and sign out" variant="plain" onPress={onSignOut} />
      </View>
    </View>
  )
}
