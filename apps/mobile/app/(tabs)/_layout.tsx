import React from 'react'
import { Platform, View, useWindowDimensions } from 'react-native'
import { NativeTabs } from 'expo-router/unstable-native-tabs'
import { usePathname } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, Host, Image as Symbol, Menu } from '@expo/ui/swift-ui'
import { accessibilityLabel, contentShape, frame, shapes } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'
import { useIsSidebarPermanent } from '../../contexts/DrawerContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import { MODE_OPTIONS, modeIcon, useMode } from '../../contexts/ModeContext'
import { useTabUnread } from '../../lib/tabUnread'
import { NeedsYouBar } from '../../components/attention/NeedsYou'

/**
 * On iOS 26 the tab bar is a floating Liquid Glass capsule. UIKit's default
 * bar appearance still paints an opaque band with a hairline behind it once
 * content scrolls under (or when a screen has no scroll view), and the capsule
 * then crosses that line. Keep the bar clear, as it is at the scroll edge, and
 * let the system's scroll-edge effect keep the capsule legible.
 */
const GLASS_TAB_BAR =
  Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26
    ? ({ blurEffect: 'none', backgroundColor: 'transparent', shadowColor: 'transparent' } as const)
    : {}

/** The system tab bar's separate circle on iPhone (iOS 26), measured in points. */
const MODE_BUTTON = { size: 62, right: 21, aboveHomeIndicator: 19 }
const HOME_PAGES = new Set(['/work', '/agents', '/chats', '/files'])

/**
 * The app's primary navigation: a native UITabBarController (Liquid Glass on
 * iOS 26). On iPad the permanent sidebar replaces its bar. Mirrors the web app's Work, Agents, Chats and
 * Files; Automations, Extensions, Activity and Settings live in the account
 * sheet; Search is in each tab's header. The separate circle is the Workspace |
 * Personal switch: on iPhone a native menu sits over it, and elsewhere the tab
 * opens a page with the same choice.
 */
export default function TabLayout(): React.ReactElement {
  const { theme, isDark } = useTheme()
  const { isFeatureEnabled, capabilities } = useAppSession()
  const { mode, setMode, canSwitch } = useMode()
  const { bottom } = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const unreadAgents = useTabUnread('agents')
  const unreadChats = useTabUnread('chats')
  const label = MODE_OPTIONS.find((option) => option.value === mode)?.label ?? 'Workspace'
  // On iPad the app's own sidebar (`PermanentSidebar`) stands in for the tab bar.
  const sidebar = useIsSidebarPermanent()
  const compact = width < 700
  // Only on each tab's own list: a page opened from it has its own actions at the bottom.
  const home = HOME_PAGES.has(usePathname())
  return (
    <View style={{ flex: 1 }}>
      {/* The bar never minimizes: minimized, it splits into the current tab and
          the mode circle at opposite edges with a wide gap between them. */}
      <NativeTabs tintColor={theme.foreground} minimizeBehavior="never" hidden={sidebar} {...GLASS_TAB_BAR}>
        <NativeTabs.Trigger name="work">
          <NativeTabs.Trigger.Icon sf="checklist" md="checklist" />
          <NativeTabs.Trigger.Label>Work</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="agents" hidden={!isFeatureEnabled('agents')}>
          <NativeTabs.Trigger.Icon sf={{ default: 'person.2', selected: 'person.2.fill' }} md="group" />
          <NativeTabs.Trigger.Label>Agents</NativeTabs.Trigger.Label>
          {unreadAgents ? <NativeTabs.Trigger.Badge>{String(unreadAgents)}</NativeTabs.Trigger.Badge> : null}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="chats" hidden={!capabilities.chat}>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }}
            md="forum"
          />
          <NativeTabs.Trigger.Label>Chats</NativeTabs.Trigger.Label>
          {unreadChats ? <NativeTabs.Trigger.Badge>{String(unreadChats)}</NativeTabs.Trigger.Badge> : null}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="files" hidden={!capabilities.files}>
          <NativeTabs.Trigger.Icon sf={{ default: 'folder', selected: 'folder.fill' }} md="folder" />
          <NativeTabs.Trigger.Label>Files</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="mode" role="search" hidden={!canSwitch}>
          <NativeTabs.Trigger.Icon sf={modeIcon(mode)} md={mode === 'personal' ? 'person' : 'business'} />
          <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      <NeedsYouBar shown={home} bottom={sidebar ? Math.max(bottom, 16) : bottom + 62} />
      {compact && canSwitch ? (
        <Host
          style={{
            position: 'absolute',
            right: MODE_BUTTON.right,
            bottom: Math.max(bottom - MODE_BUTTON.aboveHomeIndicator, 8),
            width: MODE_BUTTON.size,
            height: MODE_BUTTON.size,
          }}
          colorScheme={isDark ? 'dark' : 'light'}
        >
          <Menu
            label={
              <Symbol
                systemName={modeIcon(mode)}
                size={24}
                // The tab's own icon shows through; this only takes the tap.
                color="#00000002"
                modifiers={[frame({ width: MODE_BUTTON.size, height: MODE_BUTTON.size }), contentShape(shapes.circle())]}
              />
            }
            modifiers={[accessibilityLabel(`Mode: ${label}`)]}
          >
            {MODE_OPTIONS.map((option) => (
              <Button
                key={option.value}
                label={option.label}
                systemImage={option.value === mode ? 'checkmark' : option.icon}
                onPress={() => setMode(option.value)}
              />
            ))}
          </Menu>
        </Host>
      ) : null}
    </View>
  )
}
