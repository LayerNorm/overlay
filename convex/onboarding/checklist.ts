import { v } from 'convex/values'
import { query } from '../_generated/server'
import { requireNativeWorkspace } from '../lib/nativeViewer'

/**
 * Which "Get started" items the member has really done in this workspace, read from what they did rather than what
 * they clicked: sent a message themselves, invited someone (or has a teammate), added a memory, and
 * imported a chat (or asked another app for its export, which `waitingFor` names). The other items
 * (subscription, connected tools, Slack, desktop) come from queries the checklist already shares with Settings.
 * Null without access to the workspace.
 */
export const progress = query({
  args: { workspaceId: v.string() },
  returns: v.union(v.null(), v.object({ firstTask: v.boolean(), invite: v.boolean(), memories: v.boolean(), chats: v.boolean(),
    waitingFor: v.union(v.null(), v.literal('chatgpt'), v.literal('claude'), v.literal('gemini')),
  })),
  handler: async (ctx, { workspaceId }) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    const sent = await ctx.db.query('conversationMessages')
      .withIndex('by_userId', q => q.eq('userId', viewer.userId))
      .filter(q => q.and(q.eq(q.field('role'), 'user'), q.eq(q.field('sentDirectly'), true)))
      .first()
    const invitation = await ctx.db.query('workspaceInvitations')
      .withIndex('by_workspaceId_createdAt', q => q.eq('workspaceId', workspaceId))
      .first()
    const members = invitation ? [] : await ctx.db.query('workspaceMemberships')
      .withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId))
      .take(2)
    const memory = await ctx.db.query('memories')
      .withIndex('by_workspaceId_userId', q => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId))
      .filter(q => q.and(q.eq(q.field('source'), 'manual'), q.eq(q.field('deletedAt'), undefined)))
      .first()
    const imported = await ctx.db.query('importedChatTotals')
      .withIndex('by_owner_source', q => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId)).collect()
    const requests = await ctx.db.query('chatExportRequests')
      .withIndex('by_owner_source', q => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId)).collect()
    return {
      chats: imported.some(row => row.chats > 0), waitingFor: requests.find(row => row.doneAt === undefined)?.source ?? null,
      firstTask: sent !== null, invite: invitation !== null || members.length > 1, memories: memory !== null,
    }
  },
})
