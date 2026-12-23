import { useMemo } from 'react'
import { api, type Id } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'

/** Live reply counts for the loaded messages. Asked about in steps, so one new message doesn't start a new read. */
export function useReplyCounts(workspaceId: string | null, conversationId: string, messageIds: readonly string[]): ReadonlyMap<string, number> {
  const saved = messageIds.filter((id) => !id.startsWith('optimistic-')).slice(-100)
  const counts = useLiveResource(
    api.collaboration.rooms.replyCounts,
    workspaceId && saved.length ? { workspaceId, conversationId: conversationId as Id<'conversations'>, messageIds: saved } : null,
  )
  return useMemo(() => new Map((counts.data ?? []).map((row) => [row.messageId as string, row.count])), [counts.data])
}
