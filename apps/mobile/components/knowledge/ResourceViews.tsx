import { NativeSegmented } from '../navigation/NativeSegmented'
import React, { useState } from 'react'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { Stack } from 'expo-router'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import {
  AtSign,
  Bell,
  Bug,
  ChevronRight,
  FileText,
  Hash,
  ListChecks,
  Search,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react-native'
import type {
  WorkspaceNotification,
  WorkspaceNotificationFilter,
} from '@overlay/workspace-contracts'
import type { Theme } from '../../constants/theme'
import { T, Button, IconButton } from '../shell/primitives'
import type { WorkspaceSearchResult } from '../../services/searchService'
import { BottomSheet } from '../ui/AppChrome'
import { AgentAvatar } from '../shell/AgentAvatar'
import { activityPreview, filterNotifications } from '../../lib/activity'
import { SkeletonRows } from '../ui/Skeleton'

export const ACTIVITY_FILTERS: WorkspaceNotificationFilter[] = [
  'all',
  'unread',
  'mentions',
  'threads',
  'reactions',
]
export const RUN_TERMINAL = new Set([
  'completed',
  'succeeded',
  'failed',
  'cancelled',
  'skipped',
  'dead_letter',
])
export function readableStep(name: string) {
  return (name.split('//').filter(Boolean).at(-1) ?? name)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
}
export function resourceDate(time: number) {
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/**
 * A resource screen inside a native stack: the navigation bar supplies the
 * title and back button; content scrolls under it.
 */
export function ResourcePage({
  theme,
  title,
  onBack,
  fill = false,
  children,
}: {
  theme: Theme
  /** Navigation-bar title. Omit to keep the title the stack already set. */
  title?: string
  /** In-screen sub-page: replaces the system back button until the page closes. */
  onBack?: () => void
  /** For a page that centers an empty state. Any other short page would scroll under the header and stay there. */
  fill?: boolean
  children: React.ReactNode
}) {
  return (
    <>
      {title !== undefined || onBack ? (
        <Stack.Screen
          options={{
            ...(title !== undefined ? { title } : {}),
            headerBackVisible: !onBack,
            gestureEnabled: !onBack,
          }}
        />
      ) : null}
      {onBack ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon="chevron.backward" accessibilityLabel="Back" onPress={onBack} />
        </Stack.Toolbar>
      ) : null}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ flexGrow: fill ? 1 : 0, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 }}
      >
        {children}
      </ScrollView>
    </>
  )
}
/**
 * Page title. A full heading becomes the inline navigation-bar title, on the
 * same row as the back button (no large-title row or in-page heading); a compact heading stays inline for document
 * titles that are part of the content.
 */
export function ResourceHeading({
  theme,
  title,
  action,
  compact = false,
}: {
  theme: Theme
  title: string
  action?: React.ReactNode
  compact?: boolean
}) {
  if (!compact) {
    return (
      <>
        <Stack.Screen options={{ title, headerLargeTitle: false }} />
        {action ? <View style={{ alignItems: 'flex-end', marginBottom: 8 }}>{action}</View> : null}
      </>
    )
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 22 }}>
      <T
        style={{
          color: theme.foreground,
          fontFamily: 'GeistMedium',
          fontSize: 20,
          letterSpacing: -0.5,
          flex: 1,
        }}
      >
        {title}
      </T>
      {action}
    </View>
  )
}
export function ResourceSheet(props: React.ComponentProps<typeof BottomSheet>) {
  return (
    <BottomSheet
      {...props}
      solid
      headerAction={
        <IconButton theme={props.theme} icon={X} label="Close" onPress={props.onClose} />
      }
    />
  )
}
export function ResourceLabel({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  return (
    <T style={{ color: theme.muted, fontSize: 11, marginTop: 22, marginBottom: 10 }}>{children}</T>
  )
}
export function ResourceState({
  theme,
  loading,
  error,
  empty,
  onRetry,
}: {
  theme: Theme
  loading?: boolean
  error?: string | null
  empty?: string
  onRetry?: () => void
}) {
  return loading ? (
    <View style={{ paddingVertical: 20 }}>
      <SkeletonRows rows={5} />
    </View>
  ) : (
    <View style={{ paddingVertical: 24, gap: 12 }}>
      <T accessibilityRole={error ? 'alert' : 'text'} style={{ color: theme.muted, fontSize: 13 }}>
        {error || empty || 'No items yet.'}
      </T>
      {error && onRetry ? (
        <Button secondary theme={theme} onPress={onRetry}>
          Try again
        </Button>
      ) : null}
    </View>
  )
}
export function ResourceInput({
  theme,
  value,
  onChange,
  placeholder,
}: {
  theme: Theme
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        borderRadius: 8,
        backgroundColor: theme.surfaceSubtle,
        paddingHorizontal: 12,
        minHeight: 42,
      }}
    >
      <Search size={15} color={theme.muted} />
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        value={value}
        onChangeText={onChange}
        style={{
          flex: 1,
          minHeight: 42,
          fontFamily: 'Geist',
          fontSize: 14,
          color: theme.foreground,
        }}
      />
    </View>
  )
}
export function ResourceTabs<Tab extends string>({
  options,
  value,
  onChange,
}: {
  theme?: Theme
  options: readonly Tab[]
  value: Tab
  onChange: (value: Tab) => void
}) {
  return (
    <NativeSegmented
      value={value}
      onChange={onChange}
      options={options.map((option) => ({ label: option[0].toUpperCase() + option.slice(1), value: option }))}
    />
  )
}
export function ResourceRow({
  theme,
  icon: Icon = FileText,
  title,
  subtitle,
  onPress,
  trailing,
  leading,
}: {
  theme: Theme
  icon?: LucideIcon
  title: string
  subtitle?: string
  onPress?: () => void
  trailing?: React.ReactNode
  leading?: React.ReactNode
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: 12,
        alignItems: 'center',
        paddingVertical: 13,
        borderRadius: 7,
        backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
      })}
    >
      {leading ?? <Icon size={18} color={theme.muted} />}
      <View style={{ flex: 1, gap: 4 }}>
        <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 13, fontFamily: 'GeistMedium' }}>
          {title}
        </T>
        {subtitle ? (
          <T numberOfLines={2} style={{ color: theme.muted, fontSize: 11, lineHeight: 17 }}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {trailing ?? (onPress ? <ChevronRight size={12} color={theme.muted} /> : null)}
    </Pressable>
  )
}

export type ResourceActor = {
  name: string
  principalType?: string
  isDefault?: boolean
  avatarShape?: string
  avatarColor?: string
}
export function ResourceAvatar({
  theme,
  dark,
  actor,
}: {
  theme: Theme
  dark: boolean
  actor: ResourceActor
}) {
  return actor.principalType === 'agent' ? (
    <AgentAvatar agent={actor} dark={dark} foreground={theme.foreground} size={22} />
  ) : (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.surfaceSubtle,
      }}
    >
      <T style={{ color: theme.muted, fontSize: 10 }}>
        {actor.name
          .split(' ')
          .map((word) => word[0])
          .slice(0, 2)
          .join('')}
      </T>
    </View>
  )
}

export function ActivityFeed({
  theme,
  items,
  filter,
  onFilter,
  onOpen,
  onReadAll,
  onBugReport,
  actors = {},
  dark = false,
}: {
  theme: Theme
  items: WorkspaceNotification[]
  filter: WorkspaceNotificationFilter
  onFilter: (filter: WorkspaceNotificationFilter) => void
  onOpen: (item: WorkspaceNotification) => void
  onReadAll: () => void
  onBugReport: () => void
  actors?: Record<string, ResourceActor>
  dark?: boolean
}) {
  const visible = filterNotifications(items, filter)
  return (
    <>
      <ResourceHeading theme={theme} title="Activity" />
      <ResourceTabs theme={theme} options={ACTIVITY_FILTERS} value={filter} onChange={onFilter} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 22,
          marginBottom: 10,
        }}
      >
        <T style={{ color: theme.muted, fontSize: 11 }}>
          {visible.length ? resourceDate(visible[0].createdAt) : ''}
        </T>
        {items.some((item) => !item.readAt) ? (
          <Pressable accessibilityRole="button" onPress={onReadAll} hitSlop={8}>
            <T style={{ color: theme.muted, fontSize: 11 }}>Mark all read</T>
          </Pressable>
        ) : null}
      </View>
      {!visible.length ? (
        <CreatureEmpty
          title="All caught up"
          detail="Mentions, replies and agent updates show up here."
          shape="blob"
          color="#8b5cf6"
        />
      ) : null}
      {visible.map((item, index) => (
        <View
          key={item.id}
          style={{
            backgroundColor: item.readAt ? 'transparent' : theme.surfaceMuted,
            borderRadius: 10,
            paddingHorizontal: 12,
          }}
        >
          {index > 0 &&
          resourceDate(item.createdAt) !== resourceDate(visible[index - 1].createdAt) ? (
            <ResourceLabel theme={theme}>{resourceDate(item.createdAt)}</ResourceLabel>
          ) : null}
          <ResourceRow
            theme={theme}
            icon={item.type === 'mention' ? AtSign : item.type === 'thread' ? Hash : Bell}
            leading={
              actors[item.actorPrincipalId ?? ''] ? (
                <ResourceAvatar
                  theme={theme}
                  dark={dark}
                  actor={actors[item.actorPrincipalId ?? '']}
                />
              ) : undefined
            }
            title={item.title}
            subtitle={activityPreview(item.body ?? '') || resourceDate(item.createdAt)}
            onPress={() => onOpen(item)}
            trailing={
              !item.readAt ? (
                <View
                  accessibilityLabel="Unread"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: theme.foreground,
                  }}
                />
              ) : (
                false
              )
            }
          />
        </View>
      ))}
      <View style={{ marginTop: 24 }}>
        <ResourceRow
          theme={theme}
          icon={Bug}
          title="Submit a bug"
          subtitle="Help improve Overlay"
          onPress={onBugReport}
        />
      </View>
    </>
  )
}

export function SearchResults({
  theme,
  query,
  onQuery,
  results,
  people = [],
  onOpen,
  onPerson,
  loading = false,
  dark = false,
}: {
  theme: Theme
  query: string
  onQuery: (value: string) => void
  results: WorkspaceSearchResult[]
  loading?: boolean
  dark?: boolean
  people?: Array<{
    id: string
    name: string
    subtitle: string
    agent?: { name: string; isDefault?: boolean; avatarColor?: string; avatarShape?: string }
  }>
  onOpen: (result: WorkspaceSearchResult) => void
  onPerson: (id: string) => void
}) {
  const [tab, setTab] = useState('All')
  const groupKinds = {
    Work: 'work',
    Chats: 'conversation',
    Files: 'file',
    Automations: 'automation',
  } as const
  const visible = results.filter(
    (result) => tab === 'All' || groupKinds[tab as keyof typeof groupKinds] === result.kind,
  )
  return (
    <>
      <ResourceInput
        theme={theme}
        value={query}
        onChange={onQuery}
        placeholder="Search workspace"
      />
      <View style={{ marginTop: 18 }}>
        <ResourceTabs
          theme={theme}
          options={['All', 'Work', 'Chats', 'Files', 'Automations']}
          value={tab}
          onChange={setTab}
        />
      </View>
      {Object.entries(groupKinds).map(([name, kind]) => (
        <View key={name}>
          {visible.some((result) => result.kind === kind) ? (
            <ResourceLabel theme={theme}>{name}</ResourceLabel>
          ) : null}
          {visible
            .filter((result) => result.kind === kind)
            .map((result) => (
              <ResourceRow
                key={result.kind + result.id}
                theme={theme}
                icon={
                  kind === 'work'
                    ? ListChecks
                    : kind === 'conversation'
                      ? Hash
                      : kind === 'automation'
                        ? Workflow
                        : FileText
                }
                title={result.title}
                subtitle={result.snippet || result.subtitle}
                onPress={() => onOpen(result)}
              />
            ))}
        </View>
      ))}
      {people.length && tab === 'All' ? (
        <>
          <ResourceLabel theme={theme}>Mention someone</ResourceLabel>
          {people.map((person) => (
            <ResourceRow
              key={person.id}
              theme={theme}
              icon={AtSign}
              title={person.name}
              subtitle={person.subtitle}
              leading={false}
              trailing={
                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                  <ResourceAvatar
                    theme={theme}
                    dark={dark}
                    actor={
                      person.agent
                        ? { ...person.agent, principalType: 'agent' }
                        : { name: person.name, principalType: 'human' }
                    }
                  />
                  <ChevronRight size={12} color={theme.muted} />
                </View>
              }
              onPress={() => onPerson(person.id)}
            />
          ))}
        </>
      ) : null}
      {!loading && query.trim().length >= 2 && !visible.length && !people.length ? (
        <ResourceState theme={theme} empty="No results" />
      ) : null}
    </>
  )
}
