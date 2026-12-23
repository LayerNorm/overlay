import React, { useEffect, useMemo, useState } from 'react'
import { Alert, FlatList } from 'react-native'
import type { Theme } from '../../constants/theme'
import { useAgentThreads, type AgentSummary } from '../../hooks/useAgentThreads'
import { usePinnedRows } from '../../hooks/usePinnedRows'
import { usePreviews } from '../../hooks/usePreviews'
import { agentRoleLine, agentRoleTag } from '../../lib/agentRoleLine'
import { orderRows, previewLine } from '../../lib/conversationOrder'
import { hapticSelect } from '../../lib/haptics'
import { setTabUnread } from '../../lib/tabUnread'
import { archiveAgentThread, type AgentRecord } from '../../services/agentThreadService'
import { updateRoomParticipantState } from '../../services/collaborationService'
import { ConversationRow, ROW_AVATAR } from '../chat/ConversationRow'
import { MessageSheet } from '../chat/MessageSheet'
import { AgentAvatar } from '../shell/AgentAvatar'

/**
 * What an agent is, beside its name: the workspace's Overlay agent and your
 * personal chief say so; other agents show their description, or nothing.
 */
export { agentRoleLine }

const STATUS_LINE: Record<Exclude<AgentSummary['status'], null>, string> = {
  needs: 'Needs your answer',
  failed: 'Could not finish',
  working: 'Working',
  ready: 'Finished',
}

/** Agents tab: every agent as a conversation, the most recent first. */
export function AgentDirectoryView({ agents, workspaceId, theme, dark, onOpen, onThreads, onProfile }: {
  agents: AgentRecord[]
  workspaceId: string | null
  theme: Theme
  dark: boolean
  /** Opens the thread the row shows, or the agent's first one. */
  onOpen: (agent: AgentRecord, conversationId?: string) => void
  onThreads: (agent: AgentRecord) => void
  onProfile: (agent: AgentRecord) => void
}) {
  const summaries = useAgentThreads(workspaceId, agents.map((agent) => agent.id))
  const previews = usePreviews(workspaceId, agents.flatMap((agent) => summaries.get(agent.id)?.latest?.conversationId ?? []))
  const { pinned, toggle } = usePinnedRows(workspaceId)
  const [heldId, setHeldId] = useState<string | null>(null)
  const rows = useMemo(() => orderRows(agents.map((agent) => {
    const summary = summaries.get(agent.id)
    const conversationId = summary?.latest?.conversationId
    const preview = conversationId ? previews.get(conversationId) : undefined
    const live = summary?.status === 'working' || Boolean(preview?.working)
    const unread = Math.max(preview?.unread ?? 0, summary?.waiting ?? 0)
    return {
      id: agent.id,
      agent,
      conversationId,
      at: preview?.at ?? summary?.latest?.at ?? 0,
      live,
      unread,
      line: live ? 'Working' : (preview && previewLine(preview, false)) ||
        (summary?.status ? STATUS_LINE[summary.status] : preview || !summary?.latest ? 'Hand me a task to get started' : summary.latest.title),
    }
  }), pinned), [agents, pinned, previews, summaries])
  const waiting = rows.filter((row) => row.unread).length
  useEffect(() => setTabUnread('agents', waiting), [waiting])
  const held = rows.find((row) => row.id === heldId)
  const change = (run: Promise<unknown>, failed: string) => void run.catch(() => Alert.alert(failed, 'Try again in a moment.'))
  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ paddingBottom: 32 }}
        renderItem={({ item }) => (
          <ConversationRow
            avatar={<AgentAvatar agent={item.agent} dark={dark} foreground={theme.foreground} size={ROW_AVATAR} working={item.live} />}
            title={item.agent.name}
            role={agentRoleTag(item.agent)}
            line={item.line}
            at={item.at || undefined}
            live={item.live}
            unread={item.unread}
            pinned={pinned.has(item.id)}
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
