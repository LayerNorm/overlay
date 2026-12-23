import { useState } from 'react'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'

export type ConversationPreview = NonNullable<FunctionReturnType<typeof api.collaboration.roomList.previews>>[number]

/** The most the server answers for at once; older rows show their title alone. */
export const PREVIEW_LIMIT = 60

/**
 * The last message, its time and the unread count of each conversation, live. A changed list keeps what was known until
 * the new answer arrives, so rows never blink.
 */
export function usePreviews(workspaceId: string | null, conversationIds: readonly string[]): ReadonlyMap<string, ConversationPreview> {
  // In a fixed order, so rows changing places doesn't ask again.
  const ids = conversationIds.slice(0, PREVIEW_LIMIT).sort()
  const { data } = useLiveResource(api.collaboration.roomList.previews, workspaceId && ids.length ? { workspaceId, conversationIds: ids } : null)
  const [kept, setKept] = useState<{ data?: typeof data; workspaceId: string | null; rows: ReadonlyMap<string, ConversationPreview> }>(
    { workspaceId, rows: new Map() },
  )
  if (kept.workspaceId !== workspaceId) setKept({ workspaceId, rows: new Map() })
  else if (data && kept.data !== data) setKept({ data, workspaceId, rows: new Map(data.map((row) => [row.conversationId, row])) })
  return kept.rows
}
