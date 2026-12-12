import type { MutationCtx, QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'
import { internal } from '../_generated/api'
import { forgetThreadSummaries } from '../lib/threadSummaries'

/**
 * The places one thread has run, when the person moves it between the cloud and their computer more than once
 * (internal/develop/private-threads.md, "Moving a thread"). Each move starts a new place that links to the last: a
 * cloud thread's `continuedFrom` names the computer thread's synced copy it came from, and a copy's
 * `continuesConversationId` names the cloud thread it came from. Walking those links gives the whole thread, oldest
 * first, so every place shows and hands its agent everything said before it.
 */

export type Place =
  | { kind: 'cloud'; conversation: Doc<'conversations'> }
  | { kind: 'computer'; copy: Doc<'localThreadCopies'> }

/** Enough for any thread a person moves by hand; it also ends a loop that bad data could make. */
const MAX_PLACES = 12

/** The place this one continues, if it is the same person's. */
async function placeBefore(ctx: Pick<QueryCtx, 'db'>, place: Place, userId: string): Promise<Place | null> {
  if (place.kind === 'cloud') {
    const copy = place.conversation.continuedFrom ? await ctx.db.get(place.conversation.continuedFrom) : null
    return copy && copy.userId === userId ? { kind: 'computer', copy } : null
  }
  const conversation = place.copy.continuesConversationId ? await ctx.db.get(place.copy.continuesConversationId) : null
  return conversation && conversation.userId === userId && conversation.deletedAt === undefined && conversation.agentId
    ? { kind: 'cloud', conversation } : null
}

/** The place this one moved on to, if it did and is still there. */
async function placeAfter(ctx: Pick<QueryCtx, 'db'>, place: Place, userId: string): Promise<Place | null> {
  if (place.kind === 'computer') {
    const conversation = place.copy.movedTo ? await ctx.db.get(place.copy.movedTo) : null
    return conversation && conversation.userId === userId && conversation.deletedAt === undefined
      ? { kind: 'cloud', conversation } : null
  }
  if (!place.conversation.movedToComputer) return null
  // Its thread on the computer, when Sync is on there; the newest if it moved more than once.
  const copy = await ctx.db.query('localThreadCopies')
    .withIndex('by_continuesConversationId', q => q.eq('continuesConversationId', place.conversation._id)).order('desc').first()
  return copy && copy.userId === userId ? { kind: 'computer', copy } : null
}

function placeId(place: Place): string {
  return place.kind === 'cloud' ? place.conversation._id : place.copy._id
}

/** Every place before `place`, oldest first. */
export async function earlierPlaces(ctx: Pick<QueryCtx, 'db'>, place: Place, userId: string): Promise<Place[]> {
  const places: Place[] = []
  const seen = new Set([placeId(place)])
  let current = place
  while (places.length < MAX_PLACES) {
    const before = await placeBefore(ctx, current, userId)
    if (!before || seen.has(placeId(before))) break
    seen.add(placeId(before))
    places.unshift(before)
    current = before
  }
  return places
}

/** Where the thread is now, following its moves on from `place`; `place` itself when it hasn't moved on. */
export async function latestPlace(ctx: Pick<QueryCtx, 'db'>, place: Place, userId: string): Promise<Place> {
  const seen = new Set([placeId(place)])
  let current = place
  for (let step = 0; step < MAX_PLACES; step++) {
    const after = await placeAfter(ctx, current, userId)
    if (!after || seen.has(placeId(after))) break
    seen.add(placeId(after))
    current = after
  }
  return current
}

/** A place's messages as synced-copy bodies, oldest first, the shape `localThreadCopyTranscript` reads. */
export async function placeBodies(ctx: Pick<QueryCtx, 'db'>, place: Place, limit: number): Promise<string[]> {
  if (place.kind === 'computer') {
    const rows = await ctx.db.query('localThreadCopyMessages')
      .withIndex('by_copyId_position', q => q.eq('copyId', place.copy._id)).order('desc').take(limit)
    return rows.reverse().map(row => row.body)
  }
  const rows = await ctx.db.query('conversationMessages')
    .withIndex('by_conversationId', q => q.eq('conversationId', place.conversation._id)).order('desc').take(limit)
  return rows.reverse().filter(inThread)
    .map(row => JSON.stringify({ id: row._id, role: row.role, parts: [{ type: 'text', text: row.content }] }))
}

/** The thread's whole text up to and including `places`' last, newest `limit` messages, for an agent's instructions. */
export async function chainBodies(ctx: Pick<QueryCtx, 'db'>, places: Place[], limit: number): Promise<string[]> {
  const bodies: string[] = []
  for (const place of [...places].reverse()) {
    if (bodies.length >= limit) break
    bodies.unshift(...await placeBodies(ctx, place, limit - bodies.length))
  }
  return bodies
}

/** The thread's own messages: no side threads, and only the first answer of a regenerated reply. */
export function inThread(row: Doc<'conversationMessages'>): boolean {
  return row.threadRootMessageId === undefined && (row.variantIndex ?? 0) === 0 && row.content.trim().length > 0
}

/** Deleting the thread deletes every place it ran before this one, so nothing of it is left behind. */
export async function deleteEarlierPlaces(ctx: MutationCtx, place: Place, userId: string): Promise<void> {
  const now = Date.now()
  for (const earlier of await earlierPlaces(ctx, place, userId)) {
    if (earlier.kind === 'computer') {
      await ctx.db.patch(earlier.copy._id, { userId: `deleted:${earlier.copy.userId}` })
      await ctx.scheduler.runAfter(0, internal.agents.localThreadCopies.finishDeleting, { copyId: earlier.copy._id })
    } else {
      await forgetThreadSummaries(ctx, earlier.conversation._id)
      await ctx.db.patch(earlier.conversation._id, { deletedAt: now, updatedAt: now })
    }
  }
}
