'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConvex, useQuery } from 'convex/react'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import type { RoomMessageRecord } from './room-message-view'
import { projectActivePublicStreams } from '@/shared/chat/public-stream-projection'
import { useLivePublicStreams } from '@/components/providers/useLivePublicStreams'
import { useMessageWindow } from '@/components/providers/useMessageWindow'
import { NO_TIMELINE_PAGING, useTimelinePaging, type TimelinePaging } from '@/components/providers/timeline-paging'
import { restoredPageSize } from '@/shared/chat/transcript-cache'
import { CHANNEL_PAGE_MESSAGES, transcriptPageMessages } from '@/shared/chat/transcript-limits'
import type { MessagePosition } from '@/shared/chat/message-position'
import {
  transcriptCache,
  useTranscriptCacheKey,
  type RoomCachedAccess,
  type RoomCachedMessage,
} from '@/components/providers/transcript-cache-client'

export type RoomSummary = {
  title: string
  conversationType: 'dm' | 'channel'
  externalPlatform: string | null
}

export type RoomPaging = {
  main: TimelinePaging
  thread: TimelinePaging
  /** Opens the page around a message. Resolves to its reply thread, or undefined if the reader can't see it. */
  openMessage: (messageId: string) => Promise<{ threadRootMessageId: string | null } | undefined>
}

export const NO_ROOM_PAGING: RoomPaging = {
  main: NO_TIMELINE_PAGING, thread: NO_TIMELINE_PAGING, openMessage: async () => undefined,
}

const messageId = (message: { id: string }) => message.id

/**
 * Owns the room transcript: the main timeline, the open reply thread and that thread's first message, read with native
 * Convex identity. Results flow into the room's merge with local optimistic rows. `onRoom` reports undefined while
 * loading and null when the member cannot read the room.
 */
export function ConvexRoomMessageSubscription({
  conversationId,
  threadRootMessageId,
  workspaceId,
  onMessages,
  onRoom,
  onPaging,
}: {
  conversationId: string
  threadRootMessageId: string | null
  workspaceId: string
  onMessages: (messages: RoomMessageRecord[]) => void
  onRoom: (room: RoomSummary | null | undefined) => void
  onPaging: (paging: RoomPaging) => void
}) {
  const client = useConvex()
  const args = useMemo(() => ({ workspaceId, conversationId: conversationId as Id<'conversations'> }), [conversationId, workspaceId])
  const room = useQuery(api.collaboration.rooms.access, args)
  const readable = Boolean(room)
  const cacheKey = useTranscriptCacheKey({ kind: 'room', conversationId }, workspaceId)
  // The live first page asks for as many rows as the restored snapshot showed, so replacing it does not shift the reader.
  const [restored] = useState(() => cacheKey ? transcriptCache.get(cacheKey) : null)
  const pageSize = transcriptPageMessages(room?.isAgentThread ? 'ai' : 'channel')
  const main = useMessageWindow({
    query: api.collaboration.rooms.messagePage,
    args: readable ? args : null,
    threadKey: `${conversationId}:${pageSize}`,
    pageSize,
    firstLimit: restoredPageSize(restored, pageSize),
  })
  const threadArgs = useMemo(() => readable && threadRootMessageId
    ? { ...args, threadRootMessageId: threadRootMessageId as Id<'conversationMessages'> } : null,
  [args, readable, threadRootMessageId])
  const thread = useMessageWindow({
    query: api.collaboration.rooms.messagePage,
    args: threadArgs,
    threadKey: `${conversationId}:${threadRootMessageId ?? ''}`,
    pageSize: CHANNEL_PAGE_MESSAGES,
  })
  // A reply thread shows the message it started from, which may be far from the loaded part of the timeline.
  const root = useQuery(api.collaboration.rooms.message, threadArgs
    ? { ...args, messageId: threadArgs.threadRootMessageId } : 'skip')

  const mainRows = main.rows
  const threadRows = thread.rows
  const loadedMessages = useMemo(() => {
    const seen = new Set<string>()
    const rows: RoomMessageRecord[] = []
    for (const { message, position } of [...mainRows, ...threadRows]) {
      // Deleted rows stay: the room renders them as tombstones.
      if ((message.conversationId && message.conversationId !== conversationId) || seen.has(message.id)) continue
      seen.add(message.id)
      rows.push({ ...message as RoomMessageRecord, insertedAt: position.insertedAt })
    }
    if (root && !seen.has(root.id)) rows.push({ ...root as RoomMessageRecord, outsideTimeline: true })
    return rows
  }, [conversationId, mainRows, root, threadRows])
  const activeMessageIds = useMemo(() => loadedMessages
    .filter(message => message.deletedAt === undefined && message.status === 'generating')
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, 50).map(message => message.id as Id<'conversationMessages'>), [loadedMessages])
  // Only subscribe while something is generating: idle rooms never depend on the stream query.
  const settings = useQuery(api.platform.uiSettings.mine, {})
  const activeStreams = useLivePublicStreams({
    // Wait for the settings, so a room opened mid-reply does not read the whole stream and then switch to
    // incremental reads (dropping the text it showed for one round trip).
    scope: room && settings !== undefined ? { workspaceId, conversationId } : null,
    messageIds: activeMessageIds,
    incremental: settings?.livePublicStreamRevision === 'incremental-v1',
    fullQuery: api.collaboration.rooms.activePublicStreams,
    updatesQuery: api.collaboration.rooms.activePublicStreamUpdates,
  })
  const projectedMessages = useMemo(
    () => projectActivePublicStreams(loadedMessages, activeStreams) as RoomMessageRecord[],
    [activeStreams, loadedMessages],
  )

  useEffect(() => { onRoom(room) }, [onRoom, room])

  const snapshotRef = useRef<{ key: string; items: RoomCachedMessage[]; access: RoomCachedAccess; isDone: boolean } | null>(null)
  useEffect(() => {
    if (!cacheKey) return
    if (room === null) {
      transcriptCache.evict(cacheKey)
      snapshotRef.current = null
    } else if (room && !main.loadingFirst) {
      // Only the newest run: what is being read beyond a gap isn't where a thread opens.
      snapshotRef.current = {
        key: cacheKey, items: main.rows.slice(0, main.liveCount).map(row => row.message), access: room,
        isDone: !main.gap && !main.hasOlder,
      }
    }
  }, [cacheKey, main.gap, main.hasOlder, main.liveCount, main.loadingFirst, main.rows, room])
  // Write back when the reader leaves, not on every streamed update.
  useEffect(() => () => {
    const snapshot = snapshotRef.current
    snapshotRef.current = null
    if (snapshot?.key !== cacheKey) return
    transcriptCache.put<RoomCachedMessage, RoomCachedAccess>(snapshot.key, {
      items: snapshot.items, summary: snapshot.access, isDone: snapshot.isDone, source: 'live',
    })
  }, [cacheKey])

  useEffect(() => {
    if (!room || main.loadingFirst) return
    // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent
    onMessages(projectedMessages)
  }, [main.loadingFirst, onMessages, projectedMessages, room, conversationId])

  const mainPaging = useTimelinePaging(main, messageId)
  const threadPaging = useTimelinePaging(thread, messageId)
  const { openAround: openMain } = main
  const { openAround: openReply } = thread
  // A linked reply opens once its thread is the open one, because changing threads starts a new window.
  const linkedReplyRef = useRef<{ threadRootMessageId: string; position: MessagePosition } | null>(null)
  useEffect(() => {
    const linked = linkedReplyRef.current
    if (!linked || linked.threadRootMessageId !== threadRootMessageId) return
    linkedReplyRef.current = null
    openReply(linked.position)
  }, [openReply, threadRootMessageId])
  const openMessage = useCallback(async (messageId: string) => {
    const place = await client.query(api.collaboration.rooms.messagePlace, { ...args, messageId })
    if (!place) return undefined
    const position = { createdAt: place.createdAt, insertedAt: place.insertedAt }
    if (!place.threadRootMessageId) openMain(position)
    else if (place.threadRootMessageId === threadRootMessageId) openReply(position)
    else linkedReplyRef.current = { threadRootMessageId: place.threadRootMessageId, position }
    return { threadRootMessageId: place.threadRootMessageId }
  }, [args, client, openMain, openReply, threadRootMessageId])
  useEffect(() => {
    onPaging({ main: mainPaging, thread: threadPaging, openMessage })
  }, [mainPaging, onPaging, openMessage, threadPaging])

  return null
}
