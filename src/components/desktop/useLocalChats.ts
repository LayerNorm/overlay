'use client'

import { useMemo } from 'react'
import { isLocalChatId } from '@/shared/agents/private-threads'
import { dispatchChatDeleted } from '@/shared/chat/chat-title'
import { useLocalThreadActions } from './useLocalThreadActions'
import { useLocalThreadDirectory } from './useLocalThreadArchive'

/** The chats on this computer, as the Chats list shows them, and what its rows can do. Empty in a browser without synced copies. */
export function useLocalChats(workspaceId: string | null) {
  const { threads, active, setArchived, setPinned, setUnread } = useLocalThreadDirectory(workspaceId)
  const actions = useLocalThreadActions(workspaceId)
  const { running, unread } = active
  const chats = useMemo(() => threads
    // A blank chat is listed once something was said in it, as in the cloud.
    .filter((thread) => isLocalChatId(thread.conversationId) && thread.started && !thread.archivedAt)
    .map((thread) => ({
      _id: thread.conversationId, title: thread.title, lastModified: thread.lastModified, conversationType: 'personal' as const,
      pinnedAt: thread.pinnedAt, unread: thread.conversationId in unread,
      activity: running.includes(thread.conversationId) ? 'working' as const : 'idle' as const,
    })), [running, threads, unread])
  return useMemo(() => ({
    chats, setArchived, setPinned, setUnread,
    rename: actions?.rename,
    remove: actions ? async (id: string) => {
      const gone = await actions.remove(id)
      if (gone) dispatchChatDeleted({ chatId: id })
      return gone
    } : undefined,
  }), [actions, chats, setArchived, setPinned, setUnread])
}
