import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import type { ChannelVisibility } from '@overlay/workspace-contracts'
import { useTheme } from '../../hooks/useTheme'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useMode } from '../../contexts/ModeContext'
import { errorText } from '../../lib/errorText'
import { hapticSelect } from '../../lib/haptics'
import { getRequestWorkspaceId } from '../../services/appApi'
import {
  addRoomParticipant,
  createChannel,
  createDirectMessage,
  searchWorkspacePrincipals,
  type RoomPrincipalOption,
} from '../../services/collaborationService'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { agentsForMode } from '../../../../src/shared/agents/last-agent-by-workspace'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { Field } from '../ui/Field'
import { SkeletonRows } from '../ui/Skeleton'

/** Sheet with Cancel on the left and one word on the right that finishes it. */
function FormSheet({ title, done, error, children }: {
  title: string
  done: { label: string; disabled: boolean; onPress: () => void }
  error?: string | null
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  const router = useRouter()
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="prominent" tintColor={theme.foreground as string} disabled={done.disabled} onPress={done.onPress}>{done.label}</Stack.Toolbar.Button>
      </Stack.Toolbar>
      {/* No automaticallyAdjustKeyboardInsets: in a sheet it scrolls the focused field under the title bar. */}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 14 }}
      >
        {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, paddingHorizontal: 16 }}>{error}</T> : null}
        {children}
      </ScrollView>
    </>
  )
}

/** Workspace people and agents, loaded once per sheet. */
function usePrincipals(workspaceId: string | null) {
  const [state, setState] = useState<{ options: RoomPrincipalOption[] | null; error: string | null }>({ options: null, error: null })
  useEffect(() => {
    if (!workspaceId) return
    let active = true
    searchWorkspacePrincipals(workspaceId)
      .then(({ options }) => { if (active) setState({ options, error: null }) })
      .catch(() => { if (active) setState({ options: [], error: 'People could not load. Check your connection.' }) })
    return () => { active = false }
  }, [workspaceId])
  return state
}

/** Everyone you can pick, with their picture and a round check. */
function PeoplePicker({ options, selected, onToggle, empty = 'Nobody else is in this workspace yet.' }: {
  empty?: string
  options: RoomPrincipalOption[] | null
  selected: readonly string[]
  onToggle: (principalId: string) => void
}) {
  const { theme, isDark } = useTheme()
  const { activeWorkspaceId } = useWorkspace()
  const { agents } = useAgentDirectory(activeWorkspaceId)
  const agentsById = useMemo(() => new Map((agents ?? []).map((agent) => [agent.principalId, agent])), [agents])
  const [query, setQuery] = useState('')
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return (options ?? []).filter((option) => !needle || `${option.name} ${option.description ?? ''}`.toLowerCase().includes(needle))
  }, [options, query])
  return (
    <View style={{ gap: 6 }}>
      {options === null || options.length > 7 ? <Field symbol="magnifyingglass" placeholder="Find someone" accessibilityLabel="Find someone" autoCapitalize="none" autoCorrect={false} onChangeText={setQuery} /> : null}
      {options === null ? <View style={{ paddingHorizontal: 4, paddingTop: 10 }}><SkeletonRows rows={5} avatar /></View> : null}
      {options && !matches.length ? <Hint>{query.trim() ? 'Nobody by that name.' : empty}</Hint> : null}
      {matches.map((option) => {
        const agent = agentsById.get(option.principalId)
        const on = selected.includes(option.principalId)
        const detail = agent ? agentRoleLine(agent) ?? 'Agent' : option.principalType === 'agent' ? 'Agent' : option.description
        return (
          <Pressable
            key={option.principalId}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={[option.name, detail].filter(Boolean).join(', ')}
            onPress={() => { hapticSelect(); onToggle(option.principalId) }}
            style={({ pressed }) => ({ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 6, borderRadius: 16, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
          >
            {agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={40} /> : <MemberAvatar name={option.name} size={40} />}
            <View style={{ flex: 1 }}>
              <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 17, lineHeight: 22, fontFamily: 'GeistMedium' }}>{option.name}</T>
              {detail ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{detail}</T> : null}
            </View>
            <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', borderWidth: on ? 0 : 1.5, borderColor: theme.mutedLight, backgroundColor: on ? theme.foreground : 'transparent' }}>
              {on ? <Image alt="" source="sf:checkmark" style={{ width: 12, height: 12 }} contentFit="contain" tintColor={theme.background as string} /> : null}
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

/** Every agent that may join a channel only you are in: your own ones and the workspace's. */
function usePersonalAgents(workspaceId: string | null): RoomPrincipalOption[] | null {
  const { agents, viewerPrincipalId } = useAgentDirectory(workspaceId)
  return useMemo(() => agents === undefined ? null : [...new Map(
    [...agentsForMode(agents ?? [], viewerPrincipalId, 'personal'), ...agentsForMode(agents ?? [], viewerPrincipalId, 'workspace')]
      .map((agent) => [agent.principalId, { principalId: agent.principalId, principalType: 'agent' as const, name: agent.name, description: agent.description }]),
  ).values()], [agents, viewerPrincipalId])
}

function toggled(values: readonly string[], id: string) {
  return values.includes(id) ? values.filter((value) => value !== id) : [...values, id]
}

/**
 * `/new-message` — pick one person or agent, or several for a group. With `add` (and `type`), adds people to that
 * room instead; with `source`, continues a personal chat with people.
 */
export function NewMessageScreen() {
  const router = useRouter()
  const params = useLocalSearchParams<{ add?: string; type?: string; exclude?: string; source?: string; agents?: string }>()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const excluded = useMemo(() => (params.exclude ? params.exclude.split(',') : []), [params.exclude])
  const principals = usePrincipals(workspaceId)
  const options = useMemo(
    () => principals.options?.filter((option) => !excluded.includes(option.principalId)) ?? null,
    [principals.options, excluded],
  )
  // A channel in Personal holds only you and agents.
  const ownAgents = usePersonalAgents(params.agents ? workspaceId : null)
  const choices = params.agents ? ownAgents?.filter((option) => !excluded.includes(option.principalId)) ?? null : options
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const addingToChannel = Boolean(params.add) && params.type !== 'dm'
  const title = params.add ? 'Add someone' : params.source ? 'Continue with people' : 'New message'

  async function submit() {
    if (!workspaceId || busy || !selected.length) return
    setBusy(true)
    setError(null)
    try {
      if (params.add && addingToChannel) {
        await Promise.all(selected.map((principalId) => addRoomParticipant(params.add!, principalId)))
        router.back()
        return
      }
      const dm = await createDirectMessage(workspaceId, {
        principalIds: params.add ? [...excluded, ...selected] : selected,
        ...(params.source ? { sourceConversationId: params.source } : {}),
      })
      if (getRequestWorkspaceId() !== workspaceId) return
      router.back()
      router.push(`/dm/${dm.conversationId}` as never)
    } catch (reason) {
      setError(errorText(reason, 'That did not work. Try again in a moment.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormSheet title={title} error={error ?? principals.error} done={{ label: 'Done', disabled: busy || !selected.length, onPress: () => void submit() }}>
      {params.add ? (addingToChannel ? null : <Hint>This starts a new group with everyone in it.</Hint>) : <Hint>Pick one, or several for a group.</Hint>}
      <PeoplePicker options={choices} empty={params.agents ? 'All your agents are already here.' : params.add ? 'Everyone in this workspace is already here.' : undefined} selected={selected} onToggle={(id) => setSelected((values) => toggled(values, id))} />
    </FormSheet>
  )
}

/** `/new-channel` — name, topic, who can see it, and members for private channels. In Personal: a name and your agents. */
export function NewChannelScreen() {
  const router = useRouter()
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const personal = useMode().mode === 'personal'
  const [visibility, setVisibility] = useState<ChannelVisibility>('public')
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const principals = usePrincipals(!personal && visibility === 'private' ? workspaceId : null)
  const ownAgents = usePersonalAgents(personal ? workspaceId : null)
  const ready = Boolean(name.trim()) && !(personal && !selected.length)

  async function submit() {
    const trimmed = name.trim().replace(/^#/, '')
    if (!workspaceId || busy || !trimmed || !ready) return
    setBusy(true)
    setError(null)
    try {
      const channel = await createChannel(workspaceId, {
        name: trimmed,
        ...(topic.trim() ? { topic: topic.trim() } : {}),
        ...(personal
          ? { scope: 'personal' as const, visibility: 'private' as const, principalIds: selected }
          : { visibility, ...(visibility === 'private' && selected.length ? { principalIds: selected } : {}) }),
      })
      if (!channel || getRequestWorkspaceId() !== workspaceId) return
      router.back()
      router.push(`/channel/${channel.conversationId}` as never)
    } catch (reason) {
      setError(errorText(reason, 'The channel could not be created. Try again in a moment.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormSheet title="New channel" error={error ?? principals.error} done={{ label: 'Create', disabled: busy || !ready, onPress: () => void submit() }}>
      <Field symbol="number" placeholder="Name" accessibilityLabel="Channel name" autoCapitalize="none" autoCorrect={false} autoFocus maxLength={80} onChangeText={setName} />
      <Field placeholder="What it’s about (optional)" accessibilityLabel="Topic" maxLength={200} onChangeText={setTopic} />
      <View style={{ height: 4 }} />
      {personal ? <Hint>Choose the agents who should be in it. Only you can see it.</Hint> : <Group label="Who can see it" inset={16}>
        <GroupRow title="Everyone in the workspace" chosen={visibility === 'public'} chevron={false} onPress={() => setVisibility('public')} />
        <GroupRow title="Only people you add" chosen={visibility === 'private'} chevron={false} onPress={() => setVisibility('private')} />
      </Group>}
      {personal ? <PeoplePicker options={ownAgents} empty="Make an agent first, in Agents." selected={selected} onToggle={(id) => setSelected((values) => toggled(values, id))} /> : null}
      {!personal && visibility === 'private' ? <Hint>Choose people and agents. Just agents is fine too.</Hint> : null}
      {!personal && visibility === 'private' ? <PeoplePicker options={principals.options} selected={selected} onToggle={(id) => setSelected((values) => toggled(values, id))} /> : null}
    </FormSheet>
  )
}
