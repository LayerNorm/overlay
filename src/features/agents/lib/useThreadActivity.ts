'use client'

import { useMemo } from 'react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { useRoomTranscript, type RoomTranscript, type RoomTranscriptMessage } from '@/components/providers/RoomTranscriptProvider'
import { useMessageWindow } from '@/components/providers/useMessageWindow'
import { usePrivateThreadActivity, type ActivityPager } from '@/components/desktop/usePrivateThreadActivity'
import { AI_THREAD_PAGE_MESSAGES } from '@/shared/chat/transcript-limits'
import { threadActivity, withLiveActivity, type ThreadActivity } from '@/shared/agents/thread-steps'

export type PagedThreadActivity = ThreadActivity & {
  /** For the whole thread, or null when only what is loaded can be counted. */
  totals: { calls: number; files: number; added: number; removed: number } | null
  error: string | null
  olderCalls: ActivityPager
  moreEdits: ActivityPager
}

/** A synced room's activity, with the live reply's work as it happens. Earlier pages load when the reader asks. */
function useRoomActivity({ messages: loaded, room }: RoomTranscript): PagedThreadActivity {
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
  const activity = useMemo(() => {
    const saved = rows.map(row => row.message as RoomTranscriptMessage).reverse()
    return threadActivity(withLiveActivity(saved, loaded))
  }, [loaded, rows])
  // One page holds both, so either button loads more of each.
  const pager = { hasMore: hasOlder, loading: loadingOlder, load: loadOlder }
  return { ...activity, totals: null, error: null, olderCalls: pager, moreEdits: pager }
}

/** The open thread's plan, tool calls and edits, however little of its transcript is loaded. */
export function useThreadActivity(): PagedThreadActivity {
  const transcript = useRoomTranscript()
  const room = useRoomActivity(transcript)
  const { privateThread, messages } = transcript
  const last = messages.at(-1)
  const local = usePrivateThreadActivity({
    workspaceId: privateThread?.workspaceId,
    threadId: privateThread?.threadId ?? null,
    live: last?.status === 'generating' ? last : null,
  })
  // An older desktop app has no activity of its own. It loads the whole thread, so the transcript has everything.
  return local.available ? local : room
}
