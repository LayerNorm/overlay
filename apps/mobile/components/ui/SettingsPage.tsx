import React, { useState } from 'react'
import { ActivityIndicator, Alert, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack } from 'expo-router'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { T } from '../shell/primitives'

/** A page of `Group`s under the navigation bar. Leave `title` out to keep the route's own. */
export function SettingsPage({ title, fill = false, children }: {
  title?: string
  /** Centers an empty state. Anything else is only as tall as it is, or a short page scrolls under the bar and stays there. */
  fill?: boolean
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  return (
    <>
      {title === undefined ? null : <Stack.Screen options={{ title }} />}
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: fill ? 1 : 0, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>{children}</ScrollView>
    </>
  )
}

export function PageLoading() {
  const { theme } = useTheme()
  return <ActivityIndicator style={{ paddingTop: 40 }} color={theme.muted as string} />
}

/** What the page is about: a picture in a circle, its name, and one line. */
export function Hero({ symbol, picture, title, detail }: { symbol?: string; /** Shown instead of a symbol. */ picture?: React.ReactNode; title: string; detail?: string }) {
  const { theme } = useTheme()
  return (
    <View style={{ alignItems: 'center', paddingTop: 14, paddingBottom: 4 }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
        {picture ?? <Image alt="" source={`sf:${symbol}`} style={{ width: 50, height: 42 }} contentFit="contain" tintColor={theme.foreground as string} />}
      </View>
      <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 23, lineHeight: 29, letterSpacing: -0.4, fontFamily: 'GeistSemibold', textAlign: 'center', paddingTop: 14 }}>{title}</T>
      {detail ? <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21, textAlign: 'center', paddingTop: 2, maxWidth: 290 }}>{detail}</T> : null}
    </View>
  )
}

/** Switches that change at once and go back if they could not be saved. */
export function useChange() {
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const change = async (key: string, on: boolean, run: () => Promise<unknown>) => {
    setPending((current) => ({ ...current, [key]: on }))
    try {
      await run()
    } catch (reason) {
      Alert.alert('Not changed', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setPending(({ [key]: _done, ...rest }) => rest)
    }
  }
  return { change, shown: (key: string, saved: boolean) => pending[key] ?? saved }
}

/** Asks before something that can't simply be switched back. */
export function confirmRemoval({ title, detail, action, failed, run }: { title: string; detail: string; action: string; failed: string; run: () => Promise<unknown> }) {
  Alert.alert(title, detail, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: () => void run().catch((reason: unknown) => Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))) },
  ])
}
