import type { QueryCtx } from '../_generated/server'
import { memoryContentKey, sameMemory } from '../../src/shared/knowledge/memory-import'

/** This owner's live memory that already says the same, if there is one. */
export async function findSameMemory(ctx: Pick<QueryCtx, 'db'>, owner: { workspaceId: string | undefined; userId: string }, content: string) {
  const rows = ctx.db.query('memories').withIndex('by_owner_contentKey', q =>
    q.eq('workspaceId', owner.workspaceId).eq('userId', owner.userId).eq('contentKey', memoryContentKey(content)))
  for await (const row of rows) if (!row.deletedAt && !row.supersededAt && sameMemory(row.content, content)) return row
  return null
}
