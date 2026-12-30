import React from 'react'
import { Pressable, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useIsSidebarPermanent } from '../../contexts/DrawerContext'
import { useContentWidth } from '../../hooks/useContentWidth'
import { Stack, useRouter } from 'expo-router'
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack'
import { useTheme } from '../../hooks/useTheme'
import { useAccountIdentity } from '../../hooks/useAccountIdentity'
import { UserAvatar } from '../identity/IdentityAvatar'
import { flightTitle, reportPill, useInFlight } from '../motion/Flight'
import { openDropMenu } from '../motion/DropMenu'
import { RollingLine } from '../motion/RollingLine'
import { GlassSurface } from '../ui/GlassSurface'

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
export function TabToolbar({ children, searchFor }: { children?: React.ReactNode; /** What Search shows first when it opens from here. */ searchFor?: 'work' }) {
  const router = useRouter()
  const identity = useAccountIdentity()
  // The iPad sidebar already holds Search and the account button.
  if (useIsSidebarPermanent()) return children ? <Stack.Toolbar placement="right">{children}</Stack.Toolbar> : null
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="magnifyingglass" accessibilityLabel="Search" onPress={() => router.push(searchFor ? { pathname: '/search', params: { kind: searchFor } } : '/search')} />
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

const PILL = 44
const PILL_PICTURE = 30
const PILL_INSET = 8

function NamePill({ id, title, subtitle, avatar, maxWidth, onPress, menu }: {
  id?: string
  title: string
  subtitle?: string
  avatar?: React.ReactNode
  maxWidth: number
  onPress?: () => void
  menu?: (close: (then?: () => void) => void) => React.ReactNode
}) {
  const { theme } = useTheme()
  const { top } = useSafeAreaInsets()
  const window = useWindowDimensions()
  const width = useContentWidth()
  // The picture is still on its way here from its row.
  const coming = useInFlight(id)
  const press = menu ? () => openDropMenu({ x: window.width - width / 2, y: top, content: menu }) : onPress
  return (
    <GlassSurface interactive={Boolean(press)} style={{ maxWidth, height: PILL, borderRadius: PILL / 2, borderCurve: 'continuous', overflow: 'hidden' }}>
      <Pressable
        accessibilityRole={press ? 'button' : 'header'}
        accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
        disabled={!press}
        onPress={press}
        onLayout={(event) => { if (id && avatar) reportPill(id, event.nativeEvent.layout.width, PILL_INSET, PILL_PICTURE) }}
        style={{ height: PILL, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: avatar ? PILL_INSET : 18, paddingRight: 18 }}
      >
        {avatar ? <View style={{ opacity: coming ? 0 : 1 }}>{avatar}</View> : null}
        <View style={{ flexShrink: 1, alignItems: avatar ? 'flex-start' : 'center' }}>
          <Text numberOfLines={1} style={{ fontFamily: 'GeistSemibold', fontSize: 16, lineHeight: 20, letterSpacing: -0.2, color: theme.foreground }}>
            {title}
          </Text>
          {subtitle ? <RollingLine text={subtitle} style={{ fontSize: 12, lineHeight: 15, color: theme.muted }} /> : null}
        </View>
      </Pressable>
    </GlassSurface>
  )
}

/** The name and picture a conversation's row had, shown at once while the conversation itself loads. */
export function OpeningHeader({ id }: { id: string }) {
  const known = flightTitle(id)
  return known ? (
    <ConversationHeader id={id} title={known.title} subtitle={known.subtitle} avatar={known.picture && React.cloneElement(known.picture, { size: PILL_PICTURE })} />
  ) : null
}

/**
 * Navigation bar for a conversation (agent thread, DM, channel, personal
 * chat): who you are talking to sits in a pill in the exact center, with the
 * back button on one side and at most one button on the other. The bar is the
 * page color, so nothing shows through it.
 */
export function ConversationHeader({
  id,
  title,
  subtitle,
  avatar,
  onPressTitle,
  menu,
  children,
}: {
  /** The conversation, so its picture can travel here from its row. */
  id?: string
  title: string
  subtitle?: string
  avatar?: React.ReactNode
  onPressTitle?: () => void
  /** What the name opens under itself, in place of `onPressTitle`. */
  menu?: React.ComponentProps<typeof NamePill>['menu']
  children?: React.ReactNode
}) {
  const { theme } = useTheme()
  const width = useContentWidth()
  // The same room on both sides, so the pill stays centered however long the name is.
  const pillWidth = width - 2 * (16 + 44 + 12)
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
          headerTitleAlign: 'center',
          title,
          // A pull to the right answers a message, so going back starts at the edge.
          fullScreenGestureEnabled: false,
          headerTitle: () => <NamePill id={id} title={title} subtitle={subtitle} avatar={avatar} maxWidth={pillWidth} onPress={onPressTitle} menu={menu} />,
        }}
      />
      {children ? <Stack.Toolbar placement="right">{children}</Stack.Toolbar> : null}
    </>
  )
}
