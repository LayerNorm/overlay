import { v } from 'convex/values'
import { mutation, query } from '../_generated/server'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { assertCanCreateInScope, listScopedRows, scopeContextLoader } from '../lib/resourceScope'
import { appPatch, editableApp } from './apps'
import { APP_LIMITS, requiredAppField } from './validation'

/** Live Extensions > Apps for the signed-in web app: list, create, edit and delete as the member. */

/** The apps a member can see in a view, live, with whether they may edit each. Null without access. */
export const list = query({
  args: { workspaceId: v.string(), view: v.optional(v.union(v.literal('personal'), v.literal('workspace'), v.literal('archived'))) },
  handler: async (ctx, { workspaceId, view }) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    const rows = await listScopedRows(ctx, {
      userId: viewer.userId, workspaceId, view,
      fetchMine: async () => (await ctx.db.query('apps').withIndex('by_userId', q => q.eq('userId', viewer.userId)).order('desc').collect())
        .filter(row => row.workspaceId === workspaceId),
      fetchShared: async ws => await ctx.db.query('apps')
        .withIndex('by_workspaceId_scope_archivedAt', q => q.eq('workspaceId', ws).eq('scope', 'workspace')).collect(),
    })
    const access = scopeContextLoader(ctx, viewer.userId)
    return await Promise.all(rows
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(async ({ html, ...row }) => ({ ...row, size: html.length, canEdit: await access.canEdit(row) })))
  },
})

/** One app with its HTML, for the editor. Null when the member may not read it. */
export const get = query({
  args: { workspaceId: v.string(), appId: v.id('apps') },
  handler: async (ctx, { workspaceId, appId }) => {
    let viewer
    try {
      viewer = await requireNativeWorkspace(ctx, workspaceId)
    } catch {
      return null
    }
    const app = await ctx.db.get(appId)
    if (!app || app.workspaceId !== workspaceId) return null
    const access = scopeContextLoader(ctx, viewer.userId)
    if (!(await access.canRead(app))) return null
    return { ...app, canEdit: await access.canEdit(app) }
  },
})

export const create = mutation({
  args: {
    workspaceId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    html: v.string(),
    scope: v.optional(v.union(v.literal('personal'), v.literal('workspace'))),
  },
  handler: async (ctx, args) => {
    const viewer = await requireNativeWorkspace(ctx, args.workspaceId)
    const scope = await assertCanCreateInScope(ctx, { kind: 'extension', scope: args.scope, workspaceId: args.workspaceId, userId: viewer.userId })
    const now = Date.now()
    return await ctx.db.insert('apps', {
      userId: viewer.userId,
      workspaceId: args.workspaceId,
      scope,
      name: requiredAppField(args.name, 'name'),
      description: (args.description ?? '').trim().slice(0, APP_LIMITS.description),
      html: requiredAppField(args.html, 'html'),
      origin: 'user',
      version: 1,
      createdAt: now,
      updatedAt: now,
    })
  },
})

/** Edits an app. A stale editor (its `expectedUpdatedAt` no longer current) is refused instead of overwriting. */
export const update = mutation({
  args: {
    workspaceId: v.string(),
    appId: v.id('apps'),
    expectedUpdatedAt: v.optional(v.number()),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    html: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, appId, expectedUpdatedAt, ...updates }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    const app = await editableApp(ctx, viewer.userId, workspaceId, appId)
    if (app.archivedAt !== undefined) throw new Error('APP_INVALID:archived')
    if (expectedUpdatedAt !== undefined && app.updatedAt !== expectedUpdatedAt) throw new Error('APP_INVALID:conflict')
    await ctx.db.patch(appId, appPatch(app, updates))
    return null
  },
})

export const remove = mutation({
  args: { workspaceId: v.string(), appId: v.id('apps') },
  returns: v.null(),
  handler: async (ctx, { workspaceId, appId }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    await editableApp(ctx, viewer.userId, workspaceId, appId)
    await ctx.db.delete(appId)
    return null
  },
})
