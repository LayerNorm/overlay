import { v } from 'convex/values'
import { mutation, query } from '../_generated/server'
import type { Id } from '../_generated/dataModel'
import { requireAccessToken, validateServerSecret } from '../lib/auth'
import { assertCanCreateInScope, getReadableRow, listScopedRows, scopeContextLoader } from '../lib/resourceScope'
import { scopeMutations } from '../lib/scopeMutations'
import { APP_LIMITS, requiredAppField } from './validation'

/**
 * Server-side API for Extensions > Apps, used by `/api/v1/apps` (agent tools, outside clients) and the sandboxed app
 * page. The signed-in web UI uses `appsBrowse` instead.
 */

const scopeArg = v.optional(v.union(v.literal('personal'), v.literal('workspace')))
const viewArg = v.optional(v.union(v.literal('personal'), v.literal('workspace'), v.literal('archived')))

export const { setScope, archive, restore } = scopeMutations('apps', 'extension')

async function authorize(params: { accessToken?: string; serverSecret?: string; userId: string }) {
  if (validateServerSecret(params.serverSecret)) return
  await requireAccessToken(params.accessToken ?? '', params.userId)
}

/** Apps the caller can see in a view, without their HTML (it can be large); newest first. */
export const list = query({
  args: {
    userId: v.string(), workspaceId: v.optional(v.string()), accessToken: v.optional(v.string()), serverSecret: v.optional(v.string()),
    view: viewArg,
  },
  handler: async (ctx, { userId, workspaceId, accessToken, serverSecret, view }) => {
    try {
      await authorize({ userId, accessToken, serverSecret })
    } catch {
      return []
    }
    const rows = await listScopedRows(ctx, {
      userId, workspaceId, view,
      fetchMine: async () => (await ctx.db.query('apps').withIndex('by_userId', q => q.eq('userId', userId)).order('desc').collect())
        .filter(row => (workspaceId !== undefined ? row.workspaceId === workspaceId : true)),
      fetchShared: async ws => await ctx.db.query('apps')
        .withIndex('by_workspaceId_scope_archivedAt', q => q.eq('workspaceId', ws).eq('scope', 'workspace')).collect(),
    })
    return rows
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(({ html, ...row }) => ({ ...row, size: html.length }))
  },
})

/** One app with its HTML, when the caller may read it (theirs, or shared with a workspace they belong to). */
export const get = query({
  args: { appId: v.string(), userId: v.string(), workspaceId: v.optional(v.string()), accessToken: v.optional(v.string()), serverSecret: v.optional(v.string()) },
  handler: async (ctx, { appId, userId, workspaceId, accessToken, serverSecret }) => {
    try {
      await authorize({ userId, accessToken, serverSecret })
    } catch {
      return null
    }
    const id = ctx.db.normalizeId('apps', appId)
    if (!id) return null
    return await getReadableRow(ctx, { row: await ctx.db.get(id), userId, workspaceId })
  },
})

export const create = mutation({
  args: {
    userId: v.string(),
    workspaceId: v.optional(v.string()),
    accessToken: v.optional(v.string()),
    serverSecret: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    html: v.string(),
    scope: scopeArg,
    origin: v.optional(v.union(v.literal('user'), v.literal('agent'))),
    conversationId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await authorize(args)
    const scope = await assertCanCreateInScope(ctx, { kind: 'extension', scope: args.scope, workspaceId: args.workspaceId, userId: args.userId })
    const now = Date.now()
    return await ctx.db.insert('apps', {
      userId: args.userId,
      workspaceId: args.workspaceId,
      scope,
      name: requiredAppField(args.name, 'name'),
      description: (args.description ?? '').trim().slice(0, APP_LIMITS.description),
      html: requiredAppField(args.html, 'html'),
      ...(args.origin ? { origin: args.origin } : {}),
      ...(args.conversationId ? { conversationId: args.conversationId } : {}),
      version: 1,
      createdAt: now,
      updatedAt: now,
    })
  },
})

export const update = mutation({
  args: {
    appId: v.id('apps'),
    userId: v.string(),
    workspaceId: v.optional(v.string()),
    accessToken: v.optional(v.string()),
    serverSecret: v.optional(v.string()),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    html: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { appId, userId, workspaceId, accessToken, serverSecret, ...updates }) => {
    await authorize({ userId, accessToken, serverSecret })
    const app = await editableApp(ctx, userId, workspaceId, appId)
    if (app.archivedAt !== undefined) throw new Error('APP_INVALID:archived')
    await ctx.db.patch(appId, appPatch(app, updates))
    return null
  },
})

export const remove = mutation({
  args: { appId: v.id('apps'), userId: v.string(), workspaceId: v.optional(v.string()), accessToken: v.optional(v.string()), serverSecret: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { appId, userId, workspaceId, accessToken, serverSecret }) => {
    await authorize({ userId, accessToken, serverSecret })
    await editableApp(ctx, userId, workspaceId, appId)
    await ctx.db.delete(appId)
    return null
  },
})

type Ctx = Parameters<typeof scopeContextLoader>[0] & { db: { get: (id: Id<'apps'>) => Promise<import('../_generated/dataModel').Doc<'apps'> | null> } }

export async function editableApp(ctx: Ctx, userId: string, workspaceId: string | undefined, appId: Id<'apps'>) {
  const app = await ctx.db.get(appId)
  if (!app || (workspaceId !== undefined && app.workspaceId !== workspaceId) || !(await scopeContextLoader(ctx, userId).canEdit(app))) {
    throw new Error('Unauthorized')
  }
  return app
}

/** The fields an edit changes; content edits bump the version. */
export function appPatch(
  app: { version?: number; updatedAt: number },
  updates: { name?: string; description?: string; html?: string },
): Record<string, unknown> {
  const patch: Record<string, unknown> = { updatedAt: Math.max(Date.now(), app.updatedAt + 1) }
  if (updates.name !== undefined) patch.name = requiredAppField(updates.name, 'name')
  if (updates.description !== undefined) patch.description = updates.description.trim().slice(0, APP_LIMITS.description)
  if (updates.html !== undefined) patch.html = requiredAppField(updates.html, 'html')
  if (updates.name !== undefined || updates.html !== undefined) patch.version = (app.version ?? 1) + 1
  return patch
}
