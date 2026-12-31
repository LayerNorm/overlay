import React, { useEffect, useRef } from 'react'
import { Alert } from 'react-native'
import Animated from 'react-native-reanimated'
import type { Theme } from '../../constants/theme'
import { useAgentRows } from '../../hooks/useConversationRows'
import { agentRoleLine, agentRoleTag } from '../../lib/agentRoleLine'
import { hapticSelect } from '../../lib/haptics'
import { setTabUnread } from '../../lib/tabUnread'
import { archiveAgentThread, type AgentRecord } from '../../services/agentThreadService'
import { updateRoomParticipantState } from '../../services/collaborationService'
import { ConversationRow, ROW_AVATAR } from '../chat/ConversationRow'
import { announceFinished } from '../motion/FinishedBanner'
import { takeOff } from '../motion/Flight'
import type { MenuGroups } from '../motion/HoldMenu'
import { showToast } from '../motion/Toast'
import { useListGlide } from '../../hooks/useListGlide'
import { AgentAvatar } from '../shell/AgentAvatar'
import { SIDEBAR_BAR_SPACE, type SidebarList } from '../shell/sidebarList'
import { SwipeRow, type SwipeAction } from '../ui/SwipeRow'
import { SIDEBAR_WIDTH } from '../../hooks/useContentWidth'

/**
 * What an agent is, beside its name: the workspace's Overlay agent and your
 * personal chief say so; other agents show their description, or nothing.
 */
export { agentRoleLine }

/** Agents tab: every agent as a conversation, the most recent first. The iPad sidebar shows the same list. */
export function AgentDirectoryView({ agents, workspaceId, theme, dark, sidebar, onOpen, onThreads, onProfile }: {
  agents: AgentRecord[]
  workspaceId: string | null
  theme: Theme
  dark: boolean
  sidebar?: SidebarList
  /** Opens the thread the row shows, or the agent's first one. */
  onOpen: (agent: AgentRecord, conversationId?: string) => void
  onThreads: (agent: AgentRecord) => void
  onProfile: (agent: AgentRecord) => void
}) {
  const { rows, pinned, toggle } = useAgentRows(workspaceId, agents)
  const glide = useListGlide(rows.length > 0)
  const waiting = rows.filter((row) => row.unread).length
  useEffect(() => setTabUnread('agents', waiting), [waiting])
  const change = (run: Promise<unknown>, failed: string) => void run.catch(() => Alert.alert(failed, 'Try again in a moment.'))
  // An agent that finishes while you are somewhere else drops in to say so. Its plain replies send no notification.
  const before = useRef(new Map<string, string | null>())
  useEffect(() => {
    for (const row of rows) {
      const was = before.current.get(row.id)
      if (was === 'working' && row.status === 'ready' && row.conversationId) {
        announceFinished({
          conversationId: row.conversationId, name: row.agent.name, line: row.line,
          picture: <AgentAvatar agent={row.agent} dark={dark} foreground={theme.foreground} size={40} />,
        })
      }
      before.current.set(row.id, row.status)
    }
  }, [dark, rows, theme.foreground])
  type Row = (typeof rows)[number]
  const open = async (row: Row) => {
    hapticSelect()
    if (row.conversationId && !sidebar) await takeOff(row.conversationId)
    onOpen(row.agent, row.conversationId)
  }
  const archive = ({ id, conversationId }: Row) => {
    if (!workspaceId || !conversationId) return
    change(archiveAgentThread(workspaceId, id, conversationId, true).then(() => showToast({
      text: 'Thread archived', icon: 'archivebox',
      undo: () => change(archiveAgentThread(workspaceId, id, conversationId, false), 'Could not bring it back'),
    })), 'Could not archive it')
  }
  const pin = (row: Row) => ({ label: pinned.has(row.id) ? 'Unpin' : 'Pin', icon: pinned.has(row.id) ? 'pin.slash.fill' : 'pin.fill', onPress: () => toggle(row.id) })
  const trailing = (row: Row): SwipeAction[] => row.conversationId && workspaceId
    ? [{ label: 'Archive', icon: 'archivebox.fill', onPress: () => archive(row) }] : []
  const actions = (row: Row): MenuGroups => [
    [
      { label: pinned.has(row.id) ? 'Unpin' : 'Pin to top', icon: pinned.has(row.id) ? 'pin.slash' : 'pin', onPress: () => toggle(row.id) },
      { label: 'Threads', icon: 'list.bullet', onPress: () => onThreads(row.agent) },
      { label: 'About this agent', icon: 'info.circle', onPress: () => onProfile(row.agent) },
    ],
    row.conversationId && workspaceId ? [
      { label: 'Mark as unread', icon: 'envelope.badge', onPress: () => change(updateRoomParticipantState(row.conversationId!, { markUnread: true }), 'Could not mark it as unread') },
      { label: 'Turn off notifications', icon: 'bell.slash', onPress: () => change(updateRoomParticipantState(row.conversationId!, { notificationLevel: 'muted' }).then(() => showToast({ text: 'Notifications are off', icon: 'bell.slash' })), 'Could not turn off notifications') },
      { label: 'Archive thread', icon: 'archivebox', onPress: () => archive(row) },
    ] : [],
  ]
  return (
    <Animated.FlatList
      data={rows}
      keyExtractor={(row) => row.id}
      itemLayoutAnimation={glide}
      contentInsetAdjustmentBehavior={sidebar ? 'never' : 'automatic'}
      style={{ backgroundColor: sidebar ? theme.sidebarSurface : theme.background }}
      contentContainerStyle={{ paddingBottom: sidebar ? SIDEBAR_BAR_SPACE : 32 }}
      renderItem={({ item }) => {
        const picture = <AgentAvatar agent={item.agent} dark={dark} foreground={theme.foreground} size={ROW_AVATAR} />
        return (
          <SwipeRow leading={[pin(item)]} trailing={trailing(item)} width={sidebar ? SIDEBAR_WIDTH : undefined}>
            <ConversationRow
              id={item.conversationId}
              avatar={React.cloneElement(picture, { working: item.live })}
              picture={picture}
              title={item.agent.name}
              subtitle={item.title && item.title !== item.agent.name ? item.title : undefined}
              peek={{ workspaceId, agent: item.agent }}
              // The sidebar is too narrow for a name and a tag.
              role={sidebar ? undefined : agentRoleTag(item.agent)}
              line={item.line}
              at={item.at || undefined}
              live={item.live}
              unread={item.unread}
              pinned={pinned.has(item.id)}
              selected={Boolean(sidebar?.openId) && sidebar?.openId === item.conversationId}
              onPress={() => void open(item)}
              actions={() => actions(item)}
            />
          </SwipeRow>
        )
      }}
    />
  )
}
