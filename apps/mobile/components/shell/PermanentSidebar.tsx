import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
import { usePathname, useRouter, type Href } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, Host, Image as Symbol, Menu } from '@expo/ui/swift-ui'
import { accessibilityLabel, contentShape, frame, shapes } from '@expo/ui/swift-ui/modifiers'
import { useAppSession } from '../../contexts/AppSessionContext'
import { MODE_OPTIONS, modeIcon, useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAccountIdentity } from '../../hooks/useAccountIdentity'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { SIDEBAR_WIDTH } from '../../hooks/useContentWidth'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { newChatRoute } from '../../lib/newChatRoute'
import { showShellExtensions, sidebarSection, type SidebarTab } from '../../lib/shellNavigation'
import { useTabUnread } from '../../lib/tabUnread'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { api } from '../../services/convexClient'
import { AgentDirectoryScreen } from '../agents/AgentThreadScreen'
import { ChatsScreen } from '../chat/ChatsScreen'
import { UserAvatar } from '../identity/IdentityAvatar'
import { GlassSurface } from '../ui/GlassSurface'
import { T } from './primitives'
import { SIDEBAR_BAR_SPACE, type SidebarList } from './sidebarList'

const BAR_HEIGHT = 58
const TITLES: Record<SidebarTab, string> = { work: 'Work', agents: 'Agents', chats: 'Chats', files: 'Files' }

/**
 * The iPad's sidebar, always beside the page and laid out like the iPhone app: the list's name with search, new and
 * your picture on top, one list at a time, and a floating bar at the bottom with Work, Agents, Chats, Files and the
 * Workspace | Personal switch.
 */
export function PermanentSidebar(): React.ReactElement {
  const { theme } = useTheme()
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const pathname = usePathname()
  const { activeWorkspaceId } = useWorkspace()
  const { mode, setMode, canSwitch } = useMode()
  const { isFeatureEnabled, capabilities } = useAppSession()
  const identity = useAccountIdentity()
  const { canCreate } = useAgentDirectory(activeWorkspaceId, 0, mode)
  const unread = { agents: useTabUnread('agents'), chats: useTabUnread('chats') }
  const showAgents = isFeatureEnabled('agents')
  const section = sidebarSection(pathname)

  // The list follows the page when it moves; picking a list leaves the page where it is.
  const [shown, setShown] = useState<{ pathname: string; list: SidebarTab }>({ pathname, list: section.list ?? 'work' })
  if (shown.pathname !== pathname) setShown({ pathname, list: section.list ?? shown.list })
  const list = shown.list

  // The page beside the sidebar changes in place: whatever was opened over the tabs closes first, so Back never
  // walks through every conversation that was looked at.
  const closeOpened = () => { if (!section.inTabs && router.canDismiss()) router.dismissAll() }
  const show = (href: Href) => {
    closeOpened()
    router.push(href)
  }
  const pick = (next: SidebarTab) => {
    hapticSelect()
    setShown({ pathname, list: next })
    if (next === 'agents' || next === 'chats') return
    closeOpened()
    router.navigate(`/${next}` as Href)
  }
  const beside: SidebarList = { openId: pathname.split('/')[2], show }

  const tabs = ([
    { id: 'work', icon: 'checklist', selected: 'checklist', shown: true },
    { id: 'agents', icon: 'person.2', selected: 'person.2.fill', shown: showAgents },
    { id: 'chats', icon: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill', shown: capabilities.chat },
    { id: 'files', icon: 'folder', selected: 'folder.fill', shown: capabilities.files },
  ] as const).filter((item) => item.shown)
  const making = [
    ...(capabilities.chat ? [{ label: 'New chat', icon: 'bubble.left', run: () => show(newChatRoute() as Href) }] : []),
    ...(capabilities.chat && mode === 'workspace' ? [
      { label: 'New message', icon: 'person', run: () => router.push('/new-message') },
      { label: 'New channel', icon: 'number', run: () => router.push('/new-channel') },
    ] : []),
    ...(showAgents && canCreate ? [{ label: 'New agent', icon: 'person.2', run: () => router.push('/agent-create') }] : []),
  ]
  const modeLabel = MODE_OPTIONS.find((option) => option.value === mode)?.label ?? 'Workspace'

  return (
    <View
      accessibilityLabel="Sidebar"
      style={{
        width: SIDEBAR_WIDTH, paddingTop: insets.top, backgroundColor: theme.sidebarSurface,
        borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: theme.border,
      }}
    >
      <View style={{ height: 54, flexDirection: 'row', alignItems: 'center', paddingLeft: 18, paddingRight: 14, gap: 2 }}>
        <T accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 28, letterSpacing: -0.6, fontFamily: 'GeistSemibold' }}>{TITLES[list]}</T>
        <Pressable accessibilityRole="button" accessibilityLabel="Search" onPress={() => show('/search')}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}>
          <Image alt="" source="sf:magnifyingglass" style={{ width: 21, height: 21 }} contentFit="contain" tintColor={theme.foreground} />
        </Pressable>
        {making.length ? <IconMenu icon="plus" label="New" size={44} items={making} /> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Account" hitSlop={6} onPress={() => show('/account')} style={({ pressed }) => ({ marginLeft: 6, opacity: pressed ? 0.7 : 1 })}>
          <UserAvatar name={identity.name} photo={identity.photo} size={32} />
        </Pressable>
      </View>

      {/* Agents and Chats stay loaded while hidden, so their unread counts keep up and a list opens at once. */}
      <View style={{ flex: 1 }}>
        {list === 'work' ? <WorkPlaces pathname={pathname} show={show} onWork={() => pick('work')} /> : null}
        {showAgents ? <KeptList shown={list === 'agents'}><AgentDirectoryScreen sidebar={beside} /></KeptList> : null}
        {capabilities.chat ? <KeptList shown={list === 'chats'}><ChatsScreen sidebar={beside} /></KeptList> : null}
        {list === 'files' ? <FilePlaces pathname={pathname} show={show} onFiles={() => pick('files')} /> : null}
      </View>

      <View style={{ position: 'absolute', left: 12, right: 12, bottom: Math.max(insets.bottom - 4, 12), flexDirection: 'row', gap: 8 }}>
        <GlassSurface style={{ flex: 1, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, padding: 4, flexDirection: 'row' }}>
          {tabs.map((tab) => {
            const selected = tab.id === list
            const count = tab.id === 'agents' || tab.id === 'chats' ? unread[tab.id] : 0
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityLabel={count ? `${TITLES[tab.id]}, ${count} unread` : TITLES[tab.id]}
                accessibilityState={{ selected }}
                onPress={() => pick(tab.id)}
                style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: (BAR_HEIGHT - 8) / 2, backgroundColor: selected ? theme.surfaceSubtle : 'transparent' }}
              >
                <View>
                  <Image alt="" source={`sf:${selected ? tab.selected : tab.icon}`} style={{ width: 22, height: 20 }} contentFit="contain" tintColor={theme.foreground} />
                  {count ? <View style={{ position: 'absolute', top: -2, right: -6, width: 8, height: 8, borderRadius: 4, backgroundColor: theme.foreground }} /> : null}
                </View>
                <T style={{ color: theme.foreground, fontSize: 11, fontFamily: selected ? 'GeistSemibold' : 'GeistMedium' }}>{TITLES[tab.id]}</T>
              </Pressable>
            )
          })}
        </GlassSurface>
        {canSwitch ? (
          <GlassSurface style={{ width: BAR_HEIGHT, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2 }}>
            <IconMenu icon={modeIcon(mode)} label={`Mode: ${modeLabel}`} size={BAR_HEIGHT}
              items={MODE_OPTIONS.map((option) => ({ label: option.label, icon: option.value === mode ? 'checkmark' : option.icon, run: () => setMode(option.value) }))} />
          </GlassSurface>
        ) : null}
      </View>
    </View>
  )
}

/** Hidden by being clear, not by `display: 'none'`, which leaves the rows without their swipe. */
function KeptList({ shown, children }: { shown: boolean; children: React.ReactNode }) {
  return (
    <View
      style={[StyleSheet.absoluteFill, { opacity: shown ? 1 : 0 }]}
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  )
}

/** The system menu under a symbol. */
function IconMenu({ icon, label, size, items }: { icon: string; label: string; size: number; items: ReadonlyArray<{ label: string; icon: string; run: () => void }> }) {
  const { theme, isDark } = useTheme()
  return (
    <Host ignoreSafeArea="all" style={{ width: size, height: size }} colorScheme={isDark ? 'dark' : 'light'}>
      <Menu
        label={<Symbol systemName={icon as never} size={20} color={theme.foreground} modifiers={[frame({ width: size, height: size }), contentShape(shapes.circle())]} />}
        modifiers={[accessibilityLabel(label)]}
      >
        {items.map((item) => <Button key={item.label} label={item.label} systemImage={item.icon as never} onPress={item.run} />)}
      </Menu>
    </Host>
  )
}

/** Work's own places: the tasks, what runs on a schedule, the apps your agents can use, and what happened. */
function WorkPlaces({ pathname, show, onWork }: { pathname: string; show: (href: Href) => void; onWork: () => void }) {
  const { bootstrap, isFeatureEnabled } = useAppSession()
  const first = pathname.split('/')[1]
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 10, paddingTop: 4, paddingBottom: SIDEBAR_BAR_SPACE, gap: 2 }}>
      <PlaceRow icon="checklist" label="Tasks" selected={first === 'work'} onPress={onWork} />
      {isFeatureEnabled('automations') ? <PlaceRow icon="clock" label="Automations" selected={first === 'automations'} onPress={() => show('/automations')} /> : null}
      {showShellExtensions(bootstrap?.featureFlagRegistry, isFeatureEnabled('extensions'))
        ? <PlaceRow icon="square.grid.2x2" label="Apps" selected={first === 'tools'} onPress={() => show('/tools')} /> : null}
      <PlaceRow icon="tray" label="Activity" selected={first === 'activity'} onPress={() => show('/activity')} />
    </ScrollView>
  )
}

/** Every file, then your folders; what changed last is on the page itself. */
function FilePlaces({ pathname, show, onFiles }: { pathname: string; show: (href: Href) => void; onFiles: () => void }) {
  const { theme } = useTheme()
  const router = useRouter()
  const { activeWorkspaceId } = useWorkspace()
  const ready = useNativeDataReady()
  const { mode } = useMode()
  const files = useLiveResource(api.files.browse.list, ready && activeWorkspaceId ? { workspaceId: activeWorkspaceId, view: mode } : null)
  const folders = (files.data ?? [])
    .filter((file) => (file.type === 'folder' || file.kind === 'folder') && !file.parentId)
    .sort((a, b) => a.name.localeCompare(b.name))
  const openFolder = pathname.startsWith('/files/file/') ? pathname.split('/')[3] : undefined
  const open = (id: string) => {
    if (id === openFolder) return
    const href = `/files/file/${id}` as Href
    // One folder takes the place of another, so Back always leads to All files.
    if (openFolder) router.replace(href)
    else show(href)
  }
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 10, paddingTop: 4, paddingBottom: SIDEBAR_BAR_SPACE, gap: 2 }}>
      <PlaceRow icon="tray.full" label="All files" selected={pathname === '/files'} onPress={onFiles} />
      {folders.length ? <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 13, fontFamily: 'GeistMedium', paddingHorizontal: 10, paddingTop: 16, paddingBottom: 6 }}>Folders</T> : null}
      {folders.map((folder) => <PlaceRow key={folder._id} icon="folder" label={folder.name} selected={openFolder === folder._id} onPress={() => open(folder._id)} />)}
    </ScrollView>
  )
}

function PlaceRow({ icon, label, selected, onPress }: { icon: string; label: string; selected: boolean; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, borderRadius: 12, borderCurve: 'continuous',
        backgroundColor: selected || pressed ? theme.surfaceSubtle : 'transparent',
      })}
    >
      <View style={{ width: 26, alignItems: 'center' }}>
        <Image alt="" source={`sf:${icon}`} style={{ width: 21, height: 21 }} contentFit="contain" tintColor={theme.foreground} />
      </View>
      <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16.5, fontFamily: selected ? 'GeistMedium' : 'Geist' }}>{label}</T>
    </Pressable>
  )
}
