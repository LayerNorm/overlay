import React, { useEffect, useState } from 'react'
import { Alert, FlatList } from 'react-native'
import type { Theme } from '../../constants/theme'
import { useAgentRows } from '../../hooks/useConversationRows'
import { agentRoleLine, agentRoleTag } from '../../lib/agentRoleLine'
import { hapticSelect } from '../../lib/haptics'
import { setTabUnread } from '../../lib/tabUnread'
import { archiveAgentThread, type AgentRecord } from '../../services/agentThreadService'
import { updateRoomParticipantState } from '../../services/collaborationService'
import { ConversationRow, ROW_AVATAR } from '../chat/ConversationRow'
import { MessageSheet } from '../chat/MessageSheet'
import { AgentAvatar } from '../shell/AgentAvatar'
import { SIDEBAR_BAR_SPACE, type SidebarList } from '../shell/sidebarList'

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
  const [heldId, setHeldId] = useState<string | null>(null)
  const waiting = rows.filter((row) => row.unread).length
  useEffect(() => setTabUnread('agents', waiting), [waiting])
  const held = rows.find((row) => row.id === heldId)
  const change = (run: Promise<unknown>, failed: string) => void run.catch(() => Alert.alert(failed, 'Try again in a moment.'))
  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        contentInsetAdjustmentBehavior={sidebar ? 'never' : 'automatic'}
        style={{ backgroundColor: sidebar ? theme.sidebarSurface : theme.background }}
        contentContainerStyle={{ paddingBottom: sidebar ? SIDEBAR_BAR_SPACE : 32 }}
        renderItem={({ item }) => (
          <ConversationRow
            avatar={<AgentAvatar agent={item.agent} dark={dark} foreground={theme.foreground} size={ROW_AVATAR} working={item.live} />}
            title={item.agent.name}
            // The sidebar is too narrow for a name and a tag.
            role={sidebar ? undefined : agentRoleTag(item.agent)}
            line={item.line}
            at={item.at || undefined}
            live={item.live}
            unread={item.unread}
            pinned={pinned.has(item.id)}
            selected={Boolean(sidebar?.openId) && sidebar?.openId === item.conversationId}
            onPress={() => { hapticSelect(); onOpen(item.agent, item.conversationId) }}
            onHold={() => { hapticSelect(); setHeldId(item.id) }}
          />
        )}
      />
      <MessageSheet
        visible={Boolean(held)}
        title={held?.agent.name}
        onClose={() => setHeldId(null)}
        groups={held ? [
          [
            { label: pinned.has(held.id) ? 'Unpin' : 'Pin to top', icon: pinned.has(held.id) ? 'pin.slash' : 'pin', onPress: () => toggle(held.id) },
            { label: 'Threads', icon: 'list.bullet', onPress: () => onThreads(held.agent) },
            { label: 'About this agent', icon: 'info.circle', onPress: () => onProfile(held.agent) },
          ],
          held.conversationId && workspaceId ? [
            { label: 'Mark as unread', icon: 'envelope.badge', onPress: () => change(updateRoomParticipantState(held.conversationId!, { markUnread: true }), 'Could not mark it as unread') },
            { label: 'Turn off notifications', icon: 'bell.slash', onPress: () => change(updateRoomParticipantState(held.conversationId!, { notificationLevel: 'muted' }), 'Could not turn off notifications') },
            { label: 'Archive', icon: 'archivebox', onPress: () => change(archiveAgentThread(workspaceId, held.id, held.conversationId!, true), 'Could not archive it') },
          ] : [],
        ] : []}
      />
    </>
  )
}
