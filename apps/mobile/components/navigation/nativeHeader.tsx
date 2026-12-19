import { Image } from 'expo-image'
import React from 'react'
import { Pressable, Text, View, useWindowDimensions } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack'
import { useTheme } from '../../hooks/useTheme'
import { useAccountIdentity } from '../../hooks/useAccountIdentity'
import { UserAvatar } from '../identity/IdentityAvatar'

/**
 * Native iOS navigation bar for every stack: system back button, large
 * titles that collapse on scroll, and the system scroll-edge material
 * (Liquid Glass on iOS 26). Screens put their scroll view first with
 * `contentInsetAdjustmentBehavior="automatic"` so content sits below it.
 */
export function useNativeHeaderOptions(): NativeStackNavigationOptions {
  const { theme } = useTheme()
  return {
    headerShown: true,
    headerTransparent: true,
    headerShadowVisible: false,
    headerLargeTitleShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal',
    headerTintColor: theme.foreground,
    headerTitleStyle: { fontFamily: 'GeistSemibold', color: theme.foreground },
    headerLargeTitleStyle: { fontFamily: 'GeistSemibold', color: theme.foreground },
    contentStyle: { backgroundColor: theme.background },
  }
}

/**
 * Options for the first screen of a tab: the title sits in the navigation bar
 * itself, leading, on the same row as the trailing buttons (no separate
 * large-title row, so content starts right under the bar).
 */
export function useTabRootOptions(title: string): NativeStackNavigationOptions {
  const { theme } = useTheme()
  return {
    title: '',
    headerLargeTitle: false,
    // A solid bar in the page color: over a see-through bar, rows scrolled under
    // the title stayed visible behind it.
    headerTransparent: false,
    headerStyle: { backgroundColor: theme.background },
    scrollEdgeEffects: { top: 'hidden' },
    unstable_headerLeftItems: () => [
      {
        type: 'custom',
        hidesSharedBackground: true,
        element: (
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={{ fontFamily: 'GeistSemibold', fontSize: 28, letterSpacing: -0.6, color: theme.foreground }}
          >
            {title}
          </Text>
        ),
      },
    ],
  }
}

/**
 * Trailing header items for a tab's root screen: Search first, then the
 * screen's own buttons and menus, and the account button last.
 */
export function TabToolbar({ children }: { children?: React.ReactNode }) {
  const router = useRouter()
  const identity = useAccountIdentity()
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="magnifyingglass" accessibilityLabel="Search" onPress={() => router.push('/search')} />
      {children}
      {/* The account button is the person's own photo (initials without one), as on web. */}
      <Stack.Toolbar.View hidesSharedBackground>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Account"
          hitSlop={6}
          onPress={() => router.push('/account')}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <UserAvatar name={identity.name} photo={identity.photo} size={32} />
        </Pressable>
      </Stack.Toolbar.View>
    </Stack.Toolbar>
  )
}

/**
 * Navigation bar for a conversation (agent thread, DM, channel, personal
 * chat): an opaque bar so the transcript and keyboard handling keep their
 * layout, with an avatar + title/subtitle in the center and actions in the
 * trailing toolbar (pass `Stack.Toolbar.*` items as children).
 */
export function ConversationHeader({
  title,
  subtitle,
  avatar,
  onPressTitle,
  children,
}: {
  title: string
  subtitle?: string
  avatar?: React.ReactNode
  onPressTitle?: () => void
  children?: React.ReactNode
}) {
  const { theme } = useTheme()
  const { width } = useWindowDimensions()
  // Leave room for the back button and the trailing toolbar buttons.
  const titleWidth = Math.max(140, width - (avatar ? 132 : 200))
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTransparent: false,
          headerLargeTitle: false,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: theme.background },
          headerTintColor: theme.foreground,
          headerBackButtonDisplayMode: 'minimal',
          title,
          headerTitleStyle: { fontFamily: 'GeistSemibold', color: theme.foreground },
          // A plain title uses the system label (native centering and truncation).
          headerTitle: !avatar && !subtitle ? undefined : () => (
            <Pressable
              accessibilityRole={onPressTitle ? 'button' : 'header'}
              accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
              disabled={!onPressTitle}
              onPress={onPressTitle}
              style={({ pressed }) => ({
                maxWidth: titleWidth,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                ...(avatar
                  ? {
                      paddingLeft: 8,
                      paddingRight: 12,
                      height: 44,
                      borderRadius: 16,
                      gap: 10,
                      backgroundColor: pressed ? theme.surfaceMuted : 'transparent',
                    }
                  : {}),
              })}
            >
              {avatar}
              <View style={{ flexShrink: 1, alignItems: avatar ? 'flex-start' : 'center' }}>
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: 'GeistSemibold', fontSize: 16, letterSpacing: -0.2, color: theme.foreground }}
                >
                  {title}
                </Text>
                {subtitle ? (
                  <Text numberOfLines={1} style={{ fontFamily: 'Geist', fontSize: 12, color: theme.muted }}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              {avatar && onPressTitle ? (
                <Image source="sf:chevron.down" style={{ width: 10, height: 6 }} contentFit="contain" tintColor={theme.mutedLight as string} />
              ) : null}
            </Pressable>
          ),
        }}
      />
      {children ? <Stack.Toolbar placement="right">{children}</Stack.Toolbar> : null}
    </>
  )
}
