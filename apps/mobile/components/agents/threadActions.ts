import { Alert } from 'react-native'
import type { ThreadActivityStatus } from '../../../../src/shared/agents/thread-activity'
import { errorText } from '../../lib/errorText'
import { archiveAgentThread, renameAgentThread, type ThreadBundle } from '../../services/agentThreadService'
import { updateRoomParticipantState } from '../../services/collaborationService'
import type { MenuGroups } from '../motion/HoldMenu'

export type AgentThread = NonNullable<ThreadBundle>['threads'][number]

/** The threads in use, pinned ones first and then the newest. */
export function activeThreads(threads: readonly AgentThread[]): AgentThread[] {
  return threads.filter((thread) => !thread.archivedAt).sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || b.lastModified - a.lastModified)
}

/** What holding one of an agent's threads offers, wherever it is listed. */
export function threadActions(workspaceId: string | null, agentId: string, statuses: ReadonlyMap<string, ThreadActivityStatus | undefined>): (thread: AgentThread) => MenuGroups {
  const change = (action: Promise<unknown>, failed: string) =>
    void action.catch((reason: unknown) => Alert.alert(failed, errorText(reason, 'Check your connection and try again.')))
  const rename = (thread: AgentThread) => Alert.prompt('Rename thread', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Save', onPress: (value?: string) => {
      const title = value?.trim()
      if (title && title !== thread.title && workspaceId) change(renameAgentThread(workspaceId, agentId, thread.conversationId, title), 'Could not rename the thread')
    } },
  ], 'plain-text', thread.title)
  // The same choices as holding a thread on the web. A thread you only read has none.
  return (thread) => {
    if (!workspaceId || thread.joined === false) return []
    const id = thread.conversationId
    const status = statuses.get(id)
    const unread = status === 'ready' || status === 'failed' || status === 'cancelled'
    const set = (state: Parameters<typeof updateRoomParticipantState>[1]) => change(updateRoomParticipantState(id, state), 'Could not update the thread')
    const archive = () => change(archiveAgentThread(workspaceId, agentId, id, !thread.archivedAt), thread.archivedAt ? 'Could not bring it back' : 'Could not archive the thread')
    if (thread.archivedAt) return [[{ label: 'Restore', icon: 'tray.and.arrow.up', onPress: archive }]]
    return [
      [
        ...(thread.startedBy ? [] : [{ label: 'Rename', icon: 'pencil', onPress: () => rename(thread) }]),
        { label: thread.pinnedAt ? 'Unpin' : 'Pin to top', icon: thread.pinnedAt ? 'pin.slash' : 'pin', onPress: () => set({ pinned: !thread.pinnedAt }) },
        // Only a finished reply can be read or unread.
        ...(unread ? [{ label: 'Mark as read', icon: 'envelope.open', onPress: () => set({ markRead: true }) }]
          : status === 'completed' ? [{ label: 'Mark as unread', icon: 'envelope.badge', onPress: () => set({ markUnread: true }) }] : []),
        { label: thread.muted ? 'Turn on notifications' : 'Turn off notifications', icon: thread.muted ? 'bell' : 'bell.slash', onPress: () => set({ notificationLevel: thread.muted ? 'all' : 'muted' }) },
      ],
      [{ label: 'Archive', icon: 'archivebox', onPress: archive }],
    ]
  }
}
