'use client'

import { useMemo } from 'react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { useRoomTranscript, type RoomTranscriptMessage, type ThreadActivityHistory } from '@/components/providers/RoomTranscriptProvider'
import { useMessageWindow } from '@/components/providers/useMessageWindow'
import { AI_THREAD_PAGE_MESSAGES } from '@/shared/chat/transcript-limits'
import { threadActivity, withLiveActivity } from './thread-activity'

/** Reads a synced room's activity while its panel is open. Earlier pages load when the reader asks. */
function useRoomActivity(room: { workspaceId: string; conversationId: string } | null): ThreadActivityHistory {
  const workspaceId = room?.workspaceId
  const conversationId = room?.conversationId
  const args = useMemo(() => workspaceId && conversationId
    ? { workspaceId, conversationId: conversationId as Id<'conversations'> } : null, [conversationId, workspaceId])
  const { rows, hasOlder, loadingOlder, loadOlder } = useMessageWindow({
    query: api.collaboration.rooms.activityPage,
    args,
    threadKey: `${workspaceId ?? ''}:${conversationId ?? ''}`,
    pageSize: AI_THREAD_PAGE_MESSAGES,
  })
  const messages = useMemo(() => rows.map(row => row.message as RoomTranscriptMessage).reverse(), [rows])
  return { messages, hasOlder, loadingOlder, loadOlder }
}

/** The open thread's plan, tool calls and edits, with the live reply's work as it happens. */
export function useThreadActivity() {
  const { messages, room, history: supplied } = useRoomTranscript()
  const read = useRoomActivity(room)
  const { messages: saved, hasOlder, loadingOlder, loadOlder } = supplied ?? read
  const activity = useMemo(() => threadActivity(withLiveActivity(saved, messages)), [messages, saved])
  return { ...activity, hasOlder, loadingOlder, loadOlder }
}
