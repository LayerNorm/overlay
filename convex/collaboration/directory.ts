import { v } from 'convex/values'
import { canManageWorkspace, DEFAULT_WORKSPACE_POLICY, type WorkspaceSetup } from '@overlay/workspace-contracts'
import type { Doc } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'
import { mutation, query } from '../_generated/server'
import { requireServerSecret } from '../lib/auth'
import { nativeViewer, requireNativeWorkspace } from '../lib/nativeViewer'
import { resolveWorkspaceHandleFor, sharingPolicyValue, workspaceValue } from './workspaces'

const MAX_DIRECTORY_ROWS = 500

/** Active and human member counts, as the account directory has always shown them. */
async function memberCounts(ctx: Pick<QueryCtx, 'db'>, workspaceId: string) {
  const [principals, memberships] = await Promise.all([
    ctx.db.query('workspacePrincipals').withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId)).take(MAX_DIRECTORY_ROWS),
    ctx.db.query('workspaceMemberships').withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId)).take(MAX_DIRECTORY_ROWS),
  ])
  const humans = new Set(principals.filter(p => p.type === 'human' && p.archivedAt === undefined).map(p => p.principalId))
  const active = memberships.filter(m => m.status === 'active')
  return { memberCount: active.length, humanMemberCount: active.filter(m => humans.has(m.principalId)).length }
}

/** The setup still waiting for this person here: their own for a workspace they created, a welcome for one they were invited to. */
async function pendingSetup(ctx: Pick<QueryCtx, 'db'>, membership: Doc<'workspaceMemberships'>): Promise<WorkspaceSetup | null> {
  if (!membership.setupPending) return null
  const inviterId = membership.invitedByPrincipalId
  if (!inviterId) return { kind: 'create' }
  const inviter = await ctx.db.query('workspacePrincipals').withIndex('by_principalId', q => q.eq('principalId', inviterId)).unique()
  return { kind: 'join', ...(inviter?.workspaceId === membership.workspaceId ? { invitedBy: inviter.displayNameOverride ?? inviter.displayName } : {}) }
}

async function workspaceSummary(ctx: Pick<QueryCtx, 'db'>, userId: string, workspace: Doc<'workspaces'>, membership: Doc<'workspaceMemberships'>) {
  const value = workspaceValue(workspace)
  const [counts, handle, setup] = await Promise.all([
    memberCounts(ctx, workspace.workspaceId),
    resolveWorkspaceHandleFor(ctx, workspace.slug, userId),
    pendingSetup(ctx, membership),
  ])
  return {
    id: value.workspaceId,
    name: value.name,
    slug: value.slug,
    kind: value.kind,
    status: value.status,
    role: membership.role,
    ...(value.iconUrl ? { iconUrl: value.iconUrl } : {}),
    ...(value.iconPreset ? { iconPreset: value.iconPreset } : {}),
    ...counts,
    ...(handle?.workspaceId === workspace.workspaceId ? { routingHandle: handle.canonicalHandle } : {}),
    ...(setup ? { setup } : {}),
  }
}

async function accountEmail(ctx: Pick<QueryCtx, 'db'>, userId: string) {
  const account = await ctx.db.query('subscriptions').withIndex('by_userId', q => q.eq('userId', userId)).first()
  return account?.email?.trim().toLowerCase()
}

/** Pending, unexpired invitations addressed to the account's email, for workspaces that still exist. */
async function receivedInvitations(ctx: Pick<QueryCtx, 'db'>, userId: string, now: number) {
  const email = await accountEmail(ctx, userId)
  if (!email) return []
  const invitations = await ctx.db.query('workspaceInvitations')
    .withIndex('by_email_status', q => q.eq('email', email).eq('status', 'pending').gt('expiresAt', now))
    .take(MAX_DIRECTORY_ROWS)
  const summaries = await Promise.all(invitations.map(async invitation => {
    const workspace = await ctx.db.query('workspaces').withIndex('by_workspaceId', q => q.eq('workspaceId', invitation.workspaceId)).unique()
    if (!workspace || workspace.status !== 'active') return null
    const inviter = await ctx.db.query('workspacePrincipals').withIndex('by_principalId', q => q.eq('principalId', invitation.invitedByPrincipalId)).unique()
    return { id: invitation.invitationId, workspaceId: workspace.workspaceId, workspaceName: workspace.name, role: invitation.role, expiresAt: invitation.expiresAt,
      ...(inviter?.workspaceId === workspace.workspaceId ? { invitedBy: inviter.displayNameOverride ?? inviter.displayName } : {}) }
  }))
  return summaries.filter(summary => summary !== null)
}

/**
 * The signed-in person's workspaces, live: every active workspace they are an active member of (the ones they
 * opened last first, then personal, then by name), the invitations waiting for them, and the workspace they last chose. A rename, icon or handle change, a
 * new member, or losing access reaches every tab at once. Null when signed out.
 */
export const workspaces = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await nativeViewer(ctx)
    if (!viewer) return null
    const principals = await ctx.db.query('workspacePrincipals')
      .withIndex('by_userId', q => q.eq('userId', viewer.userId)).take(MAX_DIRECTORY_ROWS)
    const rows = await Promise.all(principals.map(async principal => {
      if (principal.type !== 'human') return null
      const [workspace, membership] = await Promise.all([
        ctx.db.query('workspaces').withIndex('by_workspaceId', q => q.eq('workspaceId', principal.workspaceId)).unique(),
        ctx.db.query('workspaceMemberships').withIndex('by_workspaceId_principalId', q =>
          q.eq('workspaceId', principal.workspaceId).eq('principalId', principal.principalId)).unique(),
      ])
      if (!workspace || workspace.status !== 'active' || !membership || membership.status !== 'active') return null
      return await workspaceSummary(ctx, viewer.userId, workspace, membership)
    }))
    const preference = await ctx.db.query('workspaceUserPreferences')
      .withIndex('by_userId', q => q.eq('userId', viewer.userId)).unique()
    const recent = [...new Set([...preference ? [preference.activeWorkspaceId] : [], ...preference?.recentWorkspaceIds ?? []])]
    const opened = (id: string) => recent.includes(id) ? recent.indexOf(id) : recent.length
    const list = rows.filter(row => row !== null).sort((left, right) => opened(left.id) - opened(right.id)
      || Number(right.kind === 'personal') - Number(left.kind === 'personal') || left.name.localeCompare(right.name))
    const preferred = list.find(workspace => workspace.id === preference?.activeWorkspaceId)
    return {
      workspaces: list,
      activeWorkspaceId: preferred?.id ?? list[0]?.id ?? '',
      invitations: await receivedInvitations(ctx, viewer.userId, Date.now()),
    }
  },
})

/** The person finished or skipped this workspace's setup, so it is not offered again. */
export const finishSetup = mutation({
  args: { workspaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    const { membership } = await requireNativeWorkspace(ctx, workspaceId)
    if (membership.setupPending) await ctx.db.patch(membership._id, { setupPending: undefined })
    return null
  },
})

/** Turns down an invitation addressed to the account's email. One that was already answered or withdrawn is left as it is. */
export const declineInvitation = mutation({
  args: { invitationId: v.string() },
  handler: async (ctx, { invitationId }) => {
    const viewer = await nativeViewer(ctx)
    if (!viewer) throw new Error('UNAUTHENTICATED')
    const email = await accountEmail(ctx, viewer.userId)
    const invitation = await ctx.db.query('workspaceInvitations').withIndex('by_invitationId', q => q.eq('invitationId', invitationId)).unique()
    if (!email || !invitation || invitation.email !== email) throw new Error('WORKSPACE_INVITATION_NOT_FOUND')
    if (invitation.status !== 'pending') return null
    const now = Date.now()
    await ctx.db.patch(invitation._id, { status: 'cancelled', cancelledAt: now, updatedAt: now })
    return null
  },
})

/** Which workspace a `/w/<handle>` address opens for the viewer, and its current handle; null when it opens none. */
export const resolveHandle = query({
  args: { handle: v.string() },
  handler: async (ctx, { handle }) => {
    const viewer = await nativeViewer(ctx)
    return viewer ? await resolveWorkspaceHandleFor(ctx, handle, viewer.userId) : null
  },
})

/** The workspace's sharing and creation policy, live, with whether the viewer may change it. Null without access. */
export const policy = query({
  args: { workspaceId: v.string() },
  handler: async (ctx, { workspaceId }) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    const row = await ctx.db.query('workspaceSharingPolicies').withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId)).unique()
    return {
      policy: row ? sharingPolicyValue(row) : { ...DEFAULT_WORKSPACE_POLICY, workspaceId, updatedAt: 0 },
      canManage: canManageWorkspace(viewer.membership.role),
    }
  },
})

/**
 * Names for the people behind items an agent tool lists (who made a note, a file, a task), so a result can say whose it
 * is. Server-only; the asker must be an active member, and only the workspace's own human principals are named.
 */
export const memberNamesByServer = query({
  args: { serverSecret: v.string(), workspaceId: v.string(), userId: v.string(), userIds: v.array(v.string()) },
  handler: async (ctx, args): Promise<Record<string, string>> => {
    requireServerSecret(args.serverSecret)
    if (!(await isActiveMember(ctx, args.workspaceId, args.userId))) return {}
    const names: Record<string, string> = {}
    for (const userId of new Set(args.userIds.slice(0, 50))) {
      const principal = await ctx.db.query('workspacePrincipals')
        .withIndex('by_workspaceId_userId', (q) => q.eq('workspaceId', args.workspaceId).eq('userId', userId)).first()
      if (principal?.type === 'human' && principal.archivedAt === undefined) names[userId] = principal.displayName
    }
    return names
  },
})

async function isActiveMember(ctx: Pick<QueryCtx, 'db'>, workspaceId: string, userId: string): Promise<boolean> {
  const principal = await ctx.db.query('workspacePrincipals')
    .withIndex('by_workspaceId_userId', (q) => q.eq('workspaceId', workspaceId).eq('userId', userId)).first()
  if (!principal || principal.archivedAt !== undefined) return false
  const membership = await ctx.db.query('workspaceMemberships')
    .withIndex('by_workspaceId_principalId', (q) => q.eq('workspaceId', workspaceId).eq('principalId', principal.principalId)).first()
  return membership?.status === 'active'
}
