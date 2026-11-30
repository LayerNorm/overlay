import type { QueryCtx } from '../_generated/server'

type Db = Pick<QueryCtx, 'db'>

export const BLOCKED_MESSAGE_TEXT = 'Message from someone you blocked'

/** Whether one member has blocked another. Blocks are private, one-way and per workspace. */
export async function hasBlocked(
  ctx: Db,
  workspaceId: string,
  blockerPrincipalId: string,
  blockedPrincipalId: string,
): Promise<boolean> {
  return await ctx.db.query('workspaceMemberBlocks')
    .withIndex('by_workspaceId_blocker_blocked', q => q
      .eq('workspaceId', workspaceId)
      .eq('blockerPrincipalId', blockerPrincipalId)
      .eq('blockedPrincipalId', blockedPrincipalId))
    .unique() !== null
}

export async function blockedPrincipalIds(
  ctx: Db,
  workspaceId: string,
  blockerPrincipalId: string,
): Promise<Set<string>> {
  const rows = await ctx.db.query('workspaceMemberBlocks')
    .withIndex('by_workspaceId_blocker_blocked', q => q
      .eq('workspaceId', workspaceId).eq('blockerPrincipalId', blockerPrincipalId))
    .collect()
  return new Set(rows.map(row => row.blockedPrincipalId))
}

/** Refuses direct contact when either person has blocked the other, without saying who did. */
export async function assertCanContact(
  ctx: Db,
  workspaceId: string,
  actorPrincipalId: string,
  principalIds: readonly string[],
): Promise<void> {
  for (const principalId of principalIds) {
    if (principalId === actorPrincipalId) continue
    if (
      await hasBlocked(ctx, workspaceId, actorPrincipalId, principalId)
      || await hasBlocked(ctx, workspaceId, principalId, actorPrincipalId)
    ) throw new Error('MEMBER_CONTACT_UNAVAILABLE')
  }
}

/** Hides a blocked person's words from the person who blocked them, and from nobody else. */
export function hideBlockedMessage<T extends { authorPrincipalId?: string; authorKind?: string; content: string }>(
  message: T,
  blocked: ReadonlySet<string>,
): T {
  if (!message.authorPrincipalId || !blocked.has(message.authorPrincipalId)) return message
  return {
    ...message,
    content: BLOCKED_MESSAGE_TEXT,
    parts: [{ type: 'text', text: BLOCKED_MESSAGE_TEXT }],
    editHistory: undefined,
  }
}
