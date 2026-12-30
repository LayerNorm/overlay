import React, { useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import type { IntegrationSummary } from '@overlay/app-core'
import { APP_KINDS, useAppCatalog, useWorkspaceApp } from '../../hooks/useAppCatalog'
import { useCanCreate } from '../../hooks/useExtensions'
import { useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { errorText } from '../../lib/errorText'
import { isSoloWorkspace } from '../../../../src/shared/workspaces/solo-workspace'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import type { IntegrationRequestScope } from '../../services/integrationsService'
import { PillButton } from '../creatures/PillButton'
import { ResourceState } from '../knowledge/ResourceViews'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Chips } from '../ui/Chips'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { SkeletonRows } from '../ui/Skeleton'

/** What an app does, without its name again ("Gmail is Google's email service" → "Google's email service"). */
function about({ name, description }: IntegrationSummary): string {
  const rest = description.startsWith(`${name} is `) ? description.slice(name.length + 4).replace(/^(an?|the) /, '') : description
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

/** An outside app's logo on a small tile, or its first letter. */
function AppLogo({ item, size }: { item: IntegrationSummary; size: number }) {
  const { theme, isDark } = useTheme()
  const [failed, setFailed] = useState(false)
  const show = Boolean(item.logoUrl) && !failed
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.26, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: show && isDark ? '#D9D9DE' : theme.surfaceSubtle }}>
      {show
        ? <Image alt="" source={{ uri: item.logoUrl! }} style={{ width: size * 0.6, height: size * 0.6 }} contentFit="contain" onError={() => setFailed(true)} />
        : <T style={{ color: theme.muted, fontSize: size * 0.42, fontFamily: 'GeistSemibold' }}>{item.name.slice(0, 1).toUpperCase()}</T>}
    </View>
  )
}

const KINDS = [{ value: 'all', label: 'All' }, ...APP_KINDS.map(({ id, title }) => ({ value: id, label: title }))]

/** Every app to connect, by kind, with one search field over it. */
export function AppCatalog({ scope, header }: { scope: IntegrationRequestScope; header: React.ReactNode }) {
  const { theme, isDark } = useTheme()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<IntegrationSummary | null>(null)
  const [kind, setKind] = useState('all')
  const catalog = useAppCatalog(scope, query, kind === 'all' ? null : kind)
  const open = catalog.apps.find(({ item }) => item.providerKey === chosen?.providerKey)
  const working = Boolean(chosen && catalog.busy === chosen.providerKey)

  const change = async (item: IntegrationSummary, connected: boolean) => {
    try {
      if (connected) await catalog.disconnect(item)
      else if (!await catalog.connect(item)) return
      hapticSelect()
      setChosen(null)
    } catch (error) {
      Alert.alert(connected ? `${item.name} is still connected` : `${item.name} did not connect`, error instanceof Error ? error.message : 'Try again in a moment.')
    }
  }

  return (
    <>
      <FlatList
        data={catalog.apps}
        keyExtractor={({ item }) => item.providerKey}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 }}
        ListHeaderComponent={
          <View style={{ gap: 14, paddingTop: 8, paddingBottom: 8 }}>
            {header}
            <Field symbol="magnifyingglass" accessibilityLabel="Find an app" placeholder="Find an app" value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing" />
            {query.trim() ? null : <Chips options={KINDS} value={kind} onChange={setKind} />}
          </View>
        }
        ListEmptyComponent={
          catalog.failed ? <ResourceState theme={theme} error="Could not load apps." onRetry={() => void catalog.reload()} />
            : catalog.loading ? <View style={{ paddingTop: 14 }}><SkeletonRows rows={8} avatar /></View>
              : <ResourceState theme={theme} empty={query.trim() ? `No app called “${query.trim()}”.` : 'No apps here yet.'} />
        }
        renderItem={({ item: { item, connected } }) => (
          <Pressable
            accessible
            accessibilityRole="button"
            accessibilityLabel={[item.name, item.description, connected ? 'Connected' : 'Connect'].filter(Boolean).join(', ')}
            onPress={() => { hapticSelect(); setChosen(item) }}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 68, paddingVertical: 10, opacity: pressed ? 0.6 : 1 })}
          >
            <AppLogo item={item} size={42} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22, fontFamily: 'GeistMedium' }}>{item.name}</T>
              {item.description ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{about(item)}</T> : null}
            </View>
            {catalog.busy === item.providerKey ? <ActivityIndicator color={theme.muted} /> : connected ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Image alt="" source="sf:checkmark" style={{ width: 13, height: 13 }} contentFit="contain" tintColor={isDark ? '#4ade80' : '#15803d'} />
                <T style={{ color: isDark ? '#4ade80' : '#15803d', fontSize: 15 }}>Connected</T>
              </View>
            ) : (
              <View style={{ height: 36, borderRadius: 18, paddingHorizontal: 16, justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
                <T style={{ color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>Connect</T>
              </View>
            )}
          </Pressable>
        )}
      />
      <ChoiceSheet visible={Boolean(open)} title={open?.item.name ?? ''} onClose={() => { if (!working) setChosen(null) }}>
        {open ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 12 }}>
              <AppLogo item={open.item} size={56} />
              <T style={{ flex: 1, color: theme.muted, fontSize: 16, lineHeight: 23 }}>{about(open.item) || `Let Overlay work with ${open.item.name}.`}</T>
            </View>
            {open.connected && scope.scope === 'personal' ? <ShareWithWorkspace workspaceId={scope.workspaceId} item={open.item} /> : null}
            {!open.connected || catalog.canDisconnect(open.item) ? (
              <PillButton
                label={open.connected ? 'Disconnect' : 'Connect'}
                variant={open.connected ? 'secondary' : 'primary'}
                busy={working}
                onPress={() => void change(open.item, open.connected)}
              />
            ) : null}
            <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20, textAlign: 'center', paddingHorizontal: 12 }}>
              {open.connected
                ? catalog.canDisconnect(open.item) ? 'Overlay will no longer be able to use this app.' : 'Only an admin or the person who connected it can disconnect it.'
                : 'You’ll sign in to it in your browser. You can disconnect any time.'}
            </T>
          </>
        ) : null}
      </ChoiceSheet>
    </>
  )
}

/** Lets everyone in the workspace use an app you connected: the workspace signs in to an account of its own. */
function ShareWithWorkspace({ workspaceId, item }: { workspaceId: string; item: IntegrationSummary }) {
  const { activeWorkspace } = useWorkspace()
  const { canSwitch } = useMode()
  const canCreate = useCanCreate()
  const allowed = canSwitch && !isSoloWorkspace(activeWorkspace) && canCreate('extension', 'workspace')
  const { state, busy, change } = useWorkspaceApp(workspaceId, allowed ? item.providerKey : null)
  if (!allowed || !state) return null
  const name = activeWorkspace?.name || 'your workspace'
  return (
    <Group inset={16} hint={state.on
      ? state.canTurnOff ? `Agents there use the account the workspace signed in to.` : 'Only an admin or the person who turned this on can turn it off.'
      : 'You’ll sign in again and choose the account everyone uses.'}>
      <GroupRow
        title={`Everyone in ${name} can use it`}
        on={state.on}
        disabled={busy || (state.on && !state.canTurnOff)}
        onToggle={(on) => void change(on).catch((reason: unknown) => Alert.alert('Not changed', errorText(reason, 'Check your connection and try again.')))}
      />
    </Group>
  )
}
