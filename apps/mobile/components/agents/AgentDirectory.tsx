import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Image } from 'expo-image'
import { List } from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import type { AgentRecord } from '../../services/agentThreadService'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { api, subscribeConvex } from '../../services/convexClient'
import { hapticSelect } from '../../lib/haptics'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'

type Status = 'needs' | 'failed' | 'working' | 'ready' | null

const QUICK_COUNT = 4
const recentKey = (workspaceId: string) => `overlay_recent_agents:${workspaceId}`

/** Remembers which agents were opened last on this device, newest first. */
function useRecentAgents(workspaceId: string | null) {
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => {
    if (!workspaceId) return
    let active = true
    AsyncStorage.getItem(recentKey(workspaceId))
      .then((value) => {
        const ids = value ? (JSON.parse(value) as unknown) : []
        if (active && Array.isArray(ids)) setRecent(ids.filter((id): id is string => typeof id === 'string'))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [workspaceId])
  const remember = (agentId: string) => {
    if (!workspaceId) return
    const next = [agentId, ...recent.filter((id) => id !== agentId)].slice(0, 12)
    setRecent(next)
    void AsyncStorage.setItem(recentKey(workspaceId), JSON.stringify(next)).catch(() => undefined)
  }
  return { recent, remember }
}

/**
 * The most urgent state across the agent's threads (needs you, failed, working,
 * then ready to review) and how many threads wait on you (needing you, failed
 * or ready). Null when no thread has anything to show.
 */
function useAgentStatus(workspaceId: string | null, agentId: string): { status: Status; waiting: number } {
  const [state, setState] = useState<{ status: Status; waiting: number }>({ status: null, waiting: 0 })
  useEffect(() => {
    if (!workspaceId) return
    try {
      return subscribeConvex(
        api.agents.threads.activity,
        { workspaceId, agentId },
        (value) => {
          const items = value ?? []
          const states = new Set(items.map((item) => item.status))
          setState({
            status: states.has('needs_input')
              ? 'needs'
              : states.has('failed')
                ? 'failed'
                : states.has('working')
                  ? 'working'
                  : states.has('ready')
                    ? 'ready'
                    : null,
            waiting: items.filter((item) => item.status === 'needs_input' || item.status === 'failed' || item.status === 'ready').length,
          })
        },
        () => setState({ status: null, waiting: 0 }),
      )
    } catch {
      return undefined
    }
  }, [workspaceId, agentId])
  return state
}

/**
 * What an agent is, under its name: the workspace's Overlay agent and your
 * personal chief say so; other agents show their description, or nothing.
 */
export { agentRoleLine }

// A working agent says so with its moving eyes, not words: a status line only reports
// something to act on (needs you, failed, finished).
const STATUS_LABEL: Record<Exclude<Status, null | 'working'>, string> = {
  needs: 'Needs you',
  failed: 'Task failed',
  ready: 'Ready to review',
}

function QuickAgent({ agent, workspaceId, theme, dark, onOpen, onThreads }: RowProps) {
  const { status, waiting } = useAgentStatus(workspaceId, agent.id)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${agent.name}${status ? `, ${status === 'working' ? 'working' : STATUS_LABEL[status]}` : ''}`}
      accessibilityHint={onThreads ? 'Touch and hold to see its threads' : undefined}
      onPress={() => onOpen(agent)}
      onLongPress={onThreads ? () => onThreads(agent) : undefined}
      style={({ pressed }) => ({ width: 93, paddingHorizontal: 4, alignItems: 'center', gap: 8, opacity: pressed ? 0.6 : 1 })}
    >
      <View>
        <AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={56} working={status === 'working'} />
        {/* Activity is a notification badge on the avatar, like an app icon's. */}
        {waiting ? (
          <View
            style={{
              position: 'absolute',
              top: -4,
              right: -6,
              minWidth: 22,
              height: 22,
              paddingHorizontal: 6,
              borderRadius: 11,
              borderWidth: 2,
              borderColor: theme.background,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: theme.foreground,
            }}
          >
            <T style={{ fontSize: 11, fontFamily: 'GeistSemibold', color: theme.background, fontVariant: ['tabular-nums'] }}>
              {waiting > 9 ? '9+' : waiting}
            </T>
          </View>
        ) : null}
      </View>
      <View style={{ alignItems: 'center', gap: 2, alignSelf: 'stretch' }}>
        <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 13, fontFamily: 'GeistMedium' }}>
          {agent.name}
        </T>
        {status && status !== 'working' ? (
          <T numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>
            {STATUS_LABEL[status]}
          </T>
        ) : null}
      </View>
    </Pressable>
  )
}

type RowProps = {
  agent: AgentRecord
  workspaceId: string | null
  theme: Theme
  dark: boolean
  onOpen: (agent: AgentRecord) => void
  onThreads?: (agent: AgentRecord) => void
}

function AgentRow({ agent, workspaceId, theme, dark, onOpen, onThreads }: RowProps) {
  const { status } = useAgentStatus(workspaceId, agent.id)
  const role = agentRoleLine(agent)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${agent.name}`}
      onPress={() => onOpen(agent)}
      onLongPress={onThreads ? () => onThreads(agent) : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingHorizontal: 20,
        paddingVertical: 12,
        backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
      })}
    >
      <AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={44} working={status === 'working'} />
      <View style={{ flex: 1, gap: 2 }}>
        <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16, fontFamily: 'GeistMedium' }}>
          {agent.name}
        </T>
        {role ? (
          <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14 }}>
            {role}
          </T>
        ) : null}
        {status && status !== 'working' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            {status === 'needs' || status === 'failed' ? (
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.foreground }} />
            ) : null}
            <T style={{ color: theme.foreground, fontSize: 13, fontFamily: status === 'needs' || status === 'failed' ? 'GeistMedium' : 'Geist' }}>
              {STATUS_LABEL[status]}
            </T>
          </View>
        ) : null}
      </View>
      {onThreads ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${agent.name}'s threads`}
          hitSlop={8}
          onPress={() => onThreads(agent)}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
          })}
        >
          <List size={18} color={theme.muted as string} strokeWidth={1.9} />
        </Pressable>
      ) : null}
    </Pressable>
  )
}

/**
 * Agents tab: a quick-access row (the default agent and the ones opened most
 * recently on this device) above the full list. Each agent shows what it is for
 * and, live and only when there is something to show, whether it needs you,
 * is working, failed or has finished work to review.
 */
export function AgentDirectoryView({
  agents,
  workspaceId,
  theme,
  dark,
  onOpen,
  onThreads,
  onCreate,
}: {
  agents: AgentRecord[]
  workspaceId: string | null
  theme: Theme
  dark: boolean
  onOpen: (agent: AgentRecord) => void
  onThreads?: (agent: AgentRecord) => void
  onCreate?: () => void
}) {
  const { recent, remember } = useRecentAgents(workspaceId)
  const open = (agent: AgentRecord) => {
    hapticSelect()
    remember(agent.id)
    onOpen(agent)
  }
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  // Quick row: the default agent, then the most recently opened, topped up in
  // directory order. It only helps once the list is longer than the row.
  const quick = agents.length > QUICK_COUNT
    ? [
        ...new Set([
          ...agents.filter((agent) => agent.isDefault),
          ...recent.map((id) => byId.get(id)).filter((agent): agent is AgentRecord => Boolean(agent)),
          ...agents,
        ]),
      ].slice(0, QUICK_COUNT)
    : []
  const quickIds = new Set(quick.map((agent) => agent.id))
  const ordered = [
    ...agents.filter((agent) => agent.isDefault && !quickIds.has(agent.id)),
    ...agents.filter((agent) => !agent.isDefault && !quickIds.has(agent.id)),
  ]
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={{ paddingBottom: 32 }}
    >
      {quick.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 12, paddingBottom: 20, gap: 0 }}
        >
          {quick.map((agent) => (
            <QuickAgent key={agent.id} agent={agent} workspaceId={workspaceId} theme={theme} dark={dark} onOpen={open} onThreads={onThreads} />
          ))}
        </ScrollView>
      ) : null}
      {quick.length && ordered.length ? (
        <T style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 4, color: theme.muted, fontSize: 13, fontFamily: 'GeistMedium' }}>
          All agents
        </T>
      ) : null}
      {ordered.map((agent) => (
        <AgentRow key={agent.id} agent={agent} workspaceId={workspaceId} theme={theme} dark={dark} onOpen={open} onThreads={onThreads} />
      ))}
      {onCreate ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New agent"
          onPress={onCreate}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
            paddingHorizontal: 20,
            paddingVertical: 12,
            backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
          })}
        >
          <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
            <Image alt="" source="sf:plus" style={{ width: 18, height: 18 }} contentFit="contain" tintColor={theme.foreground as string} />
          </View>
          <T style={{ color: theme.foreground, fontSize: 16, fontFamily: 'GeistMedium' }}>New agent</T>
        </Pressable>
      ) : null}
      {!agents.length && !onCreate ? (
        <T style={{ color: theme.muted, textAlign: 'center', padding: 48 }}>No agents in this workspace.</T>
      ) : null}
    </ScrollView>
  )
}
