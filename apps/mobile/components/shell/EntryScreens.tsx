import React, { useEffect, useState } from 'react'
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Linking,
  ScrollView,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { WifiOff } from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import { BrandWordmark, OverlayMark } from './Brand'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { T } from './primitives'
import { CreatureField } from '../creatures/CreatureField'
import { PillButton } from '../creatures/PillButton'

export function BootScreen({ theme, animate = true }: { theme: Theme; animate?: boolean }) {
  const [brand] = useState(() => new Animated.Value(animate ? 0 : 1))
  const [tagline] = useState(() => new Animated.Value(animate ? 0 : 1))
  const [opening] = useState(() => new Animated.Value(animate ? 0 : 1))
  useEffect(() => {
    if (!animate) return
    let active = true
    let animation: Animated.CompositeAnimation | undefined
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (!active) return
      if (reduced) {
        brand.setValue(1)
        tagline.setValue(1)
        opening.setValue(1)
        return
      }
      animation = Animated.parallel([
        Animated.timing(brand, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.sequence([
          Animated.delay(900),
          Animated.timing(tagline, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.delay(1500),
          Animated.timing(opening, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      ])
      animation.start()
    })
    return () => {
      active = false
      animation?.stop()
    }
  }, [animate, brand, tagline, opening])
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.sidebarSurface,
        justifyContent: 'center',
        alignItems: 'center',
        paddingBottom: 100,
        gap: 24,
      }}
    >
      <Animated.View style={{ opacity: brand }}>
        <BrandWordmark color={theme.foreground} size={40} />
      </Animated.View>
      <Animated.View style={{ opacity: tagline }}>
        <T style={{ color: theme.muted }}>Your AI Chief of Staff.</T>
      </Animated.View>
      <Animated.View
        style={{
          opacity: opening,
          marginTop: 20,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <ActivityIndicator size="small" color={theme.muted} />
        <T style={{ color: theme.muted, fontSize: 12 }}>Opening Workspace…</T>
      </Animated.View>
    </View>
  )
}

export function SignInScreen({
  theme,
  busy,
  error,
  onSignIn,
}: {
  theme: Theme
  busy?: boolean
  error?: string | null
  onSignIn: () => void
}) {
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <CreatureField />
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 18, paddingHorizontal: 32 }}>
        <BrandWordmark size={44} color={theme.foreground} />
        <T style={{ color: theme.muted, fontSize: 18, textAlign: 'center' }}>Your AI Chief of Staff.</T>
      </View>
      <View style={{ paddingHorizontal: 24, paddingBottom: 12, gap: 14 }}>
        <PillButton
          label={busy ? 'Opening sign in…' : 'Continue'}
          busy={busy}
          onPress={onSignIn}
          accessibilityLabel="Continue to sign in"
        />
        <T style={{ color: theme.muted, fontSize: 12, textAlign: 'center', lineHeight: 18 }}>
          Sign in securely with email, Google, Apple or SSO.
        </T>
        {error ? (
          <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 13, textAlign: 'center' }}>
            {error}
          </T>
        ) : null}
      </View>
    </View>
  )
}

/** For an account with no workspace. It never says where to set one up, because setup includes payment. */
export function WorkspaceGate({
  theme,
  error,
  onRetry,
  onSignOut,
  onDeleteAccount,
}: {
  theme: Theme
  error?: string | null
  onRetry: () => void
  onSignOut: () => void
  onDeleteAccount: () => void
}) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 28, gap: 18 }}>
        <OverlayMark size={36} color={theme.foreground} />
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 24, lineHeight: 30 }}>
          No workspace yet
        </T>
        <T style={{ color: theme.muted, fontSize: 16, lineHeight: 24 }}>
          This account isn’t in an Overlay workspace. If you were invited, open the link in your invitation.
        </T>
        {error ? <T accessibilityRole="alert" style={{ color: theme.foreground }}>{error}</T> : null}
      </View>
      <View style={{ paddingHorizontal: 24, paddingBottom: 12, gap: 8 }}>
        <PillButton label="Check again" variant="secondary" onPress={onRetry} />
        <PillButton label="Use another account" variant="secondary" onPress={onSignOut} />
        <PillButton label="Delete account" variant="plain" onPress={onDeleteAccount} />
      </View>
    </SafeAreaView>
  )
}

/** Asked once per account on each device, before any content can be sent to an AI provider. */
export function AiConsentScreen({
  theme,
  error,
  onAllow,
  onDecline,
  onDeleteAccount,
}: {
  theme: Theme
  error?: string | null
  onAllow: () => void
  onDecline: () => void
  onDeleteAccount: () => void
}) {
  const link = { color: theme.foreground, textDecorationLine: 'underline' as const }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 28, gap: 18 }}>
        <OverlayMark size={36} color={theme.foreground} />
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 24, lineHeight: 30 }}>
          Share data with AI providers?
        </T>
        <T style={{ color: theme.muted, fontSize: 16, lineHeight: 24 }}>
          To answer you and do tasks, Overlay sends your messages, the files, photos and recordings you add, and
          related content from your workspace and connected apps to AI providers. This can include personal
          information.
        </T>
        <T style={{ color: theme.muted, fontSize: 16, lineHeight: 24 }}>
          These can include OpenAI, Anthropic, Google, OpenRouter, Groq and others you or your workspace choose. Only
          the providers used for your request get its data.
        </T>
        <T style={{ color: theme.muted, fontSize: 14, lineHeight: 21 }}>
          See the{' '}
          <T accessibilityRole="link" style={link} onPress={() => void Linking.openURL(`${AUTH_BASE_URL}/subprocessors`)}>
            provider list
          </T>{' '}
          and{' '}
          <T accessibilityRole="link" style={link} onPress={() => void Linking.openURL(`${AUTH_BASE_URL}/privacy`)}>
            Privacy Policy
          </T>
          . You can change this later in Settings, under Help and feedback.
        </T>
        {error ? <T accessibilityRole="alert" style={{ color: theme.foreground }}>{error}</T> : null}
      </ScrollView>
      <View style={{ paddingHorizontal: 24, paddingBottom: 12, gap: 8 }}>
        <PillButton label="Allow" variant="secondary" onPress={onAllow} />
        <PillButton label="Don’t allow and sign out" variant="secondary" onPress={onDecline} />
        <PillButton label="Delete account" variant="plain" onPress={onDeleteAccount} />
      </View>
    </SafeAreaView>
  )
}

export function OfflineBanner({ theme }: { theme: Theme }) {
  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: theme.surfaceSubtle,
        padding: 9,
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <WifiOff size={13} color={theme.muted} style={{ flexShrink: 0 }} />
      <T style={{ color: theme.muted, fontSize: 12, lineHeight: 16, flex: 1, flexShrink: 1 }}>
        Offline. Changes sync when you reconnect.
      </T>
    </View>
  )
}
