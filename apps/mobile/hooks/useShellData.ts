import { useEffect, useState } from 'react'
import type { FunctionArgs } from 'convex/server'
import { withUnreadActivity } from '../lib/sidebarChats'
import type { SidebarChat } from '../components/shell/SidebarView'
import { api, subscribeConvex } from '../services/convexClient'
import { subscribeAllPages } from '../services/convexPagination'

export function useShellChats(workspaceId: string | null, scope: 'personal' | 'workspace') {
  const [chats, setChats] = useState<SidebarChat[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset the previous workspace's subscription snapshot.
    setChats([])
    setLoading(true)
    setError(null)
    if (!workspaceId) return
    let active = true
    let personal: SidebarChat[] = []
    let rooms: SidebarChat[] = []
    let notifications: Array<{ conversationId?: string; readAt?: number }> = []
    // Your own chats, and the people and channels too: an empty list means nothing until both are in.
    const waiting = new Set(['personal', 'rooms'])
    const failed = new Set<string>()
    const report = () => {
      setLoading(waiting.size > 0 && failed.size === 0)
      setError(failed.size ? 'Unable to load conversations. Check your connection.' : null)
    }
    const emit = (from: 'personal' | 'rooms' | 'notifications') => {
      if (active) {
        waiting.delete(from)
        failed.delete(from)
        setChats(withUnreadActivity([...personal, ...rooms], notifications))
        report()
      }
    }
    // Kept for each list, so news from one can't hide that another didn't load.
    const fail = (from: 'personal' | 'rooms' | 'notifications') => {
      if (active) {
        failed.add(from)
        report()
      }
    }
    const personalArgs: Omit<FunctionArgs<typeof api.chat.personal.list>, 'paginationOpts'> = {
      workspaceId,
      archived: false,
      scope,
    }
    const stopPersonal = subscribeAllPages(
      api.chat.personal.list,
      personalArgs,
      (rows) => {
        personal = rows.map((chat) => ({
          id: chat._id,
          title: chat.title,
          kind: 'personal',
          unread: chat.unread,
          at: chat.lastModified,
          pinned: chat.pinnedAt !== undefined,
        }))
        emit('personal')
      },
      () => fail('personal'),
    )
    // In Personal these are your channels with just your agents.
    const stopRooms = subscribeConvex(
      api.collaboration.roomList.list,
      { workspaceId, kind: 'all', scope, limit: 500 },
      (result) => {
        rooms = (result?.rooms ?? []).map((room) => ({
          id: room._id,
          title: room.title,
          kind: room.conversationType,
          at: room.lastModified,
          unread: room.unread,
          pinned: room.pinnedAt !== undefined,
          muted: room.muted,
        }))
        emit('rooms')
      },
      () => fail('rooms'),
    )
    const stopNotifications =
      scope === 'workspace'
        ? subscribeConvex(
            api.collaboration.activity.notifications,
            { workspaceId },
            (value) => {
              notifications = value ?? []
              emit('notifications')
            },
            () => fail('notifications'),
          )
        : () => undefined
    return () => {
      active = false
      stopPersonal()
      stopRooms()
      stopNotifications()
    }
  }, [workspaceId, scope])
  return { chats, loading, error }
}
