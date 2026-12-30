import { paginationOptsValidator } from 'convex/server'
import { v } from 'convex/values'
import { mutation, query, type QueryCtx } from '../_generated/server'
import { getReadableRow, listScopedRows, loadScopeContext } from '../lib/resourceScope'
import { rowInView } from '../../src/shared/workspaces/resource-scope'
import { requireNativeWorkspace } from '../lib/nativeViewer'
import { browserFile, browserFileSummary, updateFileFor } from './files'

/** Rows read per source for the live tree, newest first. */
const TREE_SCAN_LIMIT = 300

const viewArg = v.optional(v.union(v.literal('personal'), v.literal('workspace'), v.literal('archived')))

async function viewerOrNull(ctx: QueryCtx, workspaceId: string) {
  try {
    return await requireNativeWorkspace(ctx, workspaceId)
  } catch {
    return null
  }
}

/**
 * The live file tree (files, folders, notes and outputs) the signed-in member can see in a workspace view. Omitting
 * the view lists everything active: their own rows plus other members' workspace-scoped ones. Rows carry metadata
 * and a note preview, never full text or storage keys; text loads per file.
 */
export const list = query({
  args: { workspaceId: v.string(), view: viewArg },
  handler: async (ctx, { workspaceId, view }) => {
    const viewer = await viewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    const rows = await listScopedRows(ctx, {
      userId: viewer.userId,
      workspaceId,
      view,
      // Own rows in the asked state, selected before the limit so newer active files never hide older archives.
      fetchMine: async () => view === 'archived'
        ? await ctx.db.query('files')
          .withIndex('by_workspaceId_userId_archivedAt', (q) => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId).gt('archivedAt', 0))
          .order('desc').take(TREE_SCAN_LIMIT)
        : await ctx.db.query('files')
          .withIndex('by_workspaceId_userId_updatedAt', (q) => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId))
          .order('desc').take(TREE_SCAN_LIMIT),
      // Shared rows in the asked state: archived ones for the Archived view, active ones otherwise.
      fetchShared: async (ws) => view === 'archived'
        ? await ctx.db.query('files')
          .withIndex('by_workspaceId_scope_archivedAt', (q) => q.eq('workspaceId', ws).eq('scope', 'workspace').gt('archivedAt', 0))
          .order('desc').take(TREE_SCAN_LIMIT)
        : await ctx.db.query('files')
          .withIndex('by_workspaceId_scope_archivedAt', (q) => q.eq('workspaceId', ws).eq('scope', 'workspace').eq('archivedAt', undefined))
          .order('desc').take(TREE_SCAN_LIMIT),
    })
    return rows
      .filter((row) => !row.deletedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(browserFileSummary)
  },
})

/** Rows read per source when listing one folder's children. */
const CHILDREN_SCAN_LIMIT = 500

/**
 * One folder's readable children in a view (the root when `parentId` is null), for resolving relative links in a
 * markdown file: metadata only, the same read rules as the tree. At most 500 per source; `complete` is false when a
 * source had more, so callers must not treat a missing or unique name as settled.
 */
export const children = query({
  args: { workspaceId: v.string(), parentId: v.union(v.string(), v.null()), view: v.union(v.literal('personal'), v.literal('workspace')) },
  handler: async (ctx, { workspaceId, parentId, view }) => {
    const viewer = await viewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    let complete = true
    const bounded = <Row,>(rows: Row[]) => {
      if (rows.length > CHILDREN_SCAN_LIMIT) complete = false
      return rows.slice(0, CHILDREN_SCAN_LIMIT)
    }
    const rows = await listScopedRows(ctx, {
      userId: viewer.userId,
      workspaceId,
      view,
      fetchMine: async () => bounded(await ctx.db.query('files')
        .withIndex('by_workspaceId_userId_parentId_updatedAt', (q) =>
          q.eq('workspaceId', workspaceId).eq('userId', viewer.userId).eq('parentId', parentId ?? undefined))
        .order('desc').take(CHILDREN_SCAN_LIMIT + 1)),
      // Selected by folder before the limit, so files elsewhere in the workspace never crowd out this folder's children.
      fetchShared: async (ws) => bounded(await ctx.db.query('files')
        .withIndex('by_workspaceId_scope_parentId', (q) => q.eq('workspaceId', ws).eq('scope', 'workspace').eq('parentId', parentId ?? undefined))
        .order('desc').take(CHILDREN_SCAN_LIMIT + 1)),
    })
    return { files: rows.filter((row) => !row.deletedAt).map(browserFileSummary), complete }
  },
})

/** Rows carry their text, so a page of long notes ends early instead of passing what one query may read. */
const PAGE_BYTES = 6_000_000

/**
 * Every file in a view, or in one of its folders, a page at a time and newest first: the way past the limits of `list`
 * and `children`. A page can hold fewer rows than asked for, because archived and deleted ones are left out after reading.
 */
export const page = query({
  args: {
    workspaceId: v.string(),
    view: v.union(v.literal('personal'), v.literal('workspace')),
    parentId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { workspaceId, view, parentId, paginationOpts }) => {
    const { userId } = await requireNativeWorkspace(ctx, workspaceId)
    const { viewer } = await loadScopeContext(ctx, workspaceId, userId)
    const files = ctx.db.query('files')
    const rows = view === 'workspace'
      ? parentId
        ? files.withIndex('by_workspaceId_scope_parentId', (q) => q.eq('workspaceId', workspaceId).eq('scope', 'workspace').eq('parentId', parentId))
        : files.withIndex('by_workspaceId_scope_archivedAt', (q) => q.eq('workspaceId', workspaceId).eq('scope', 'workspace').eq('archivedAt', undefined))
      : parentId
        ? files.withIndex('by_workspaceId_userId_parentId_updatedAt', (q) => q.eq('workspaceId', workspaceId).eq('userId', userId).eq('parentId', parentId))
        : files.withIndex('by_workspaceId_userId_updatedAt', (q) => q.eq('workspaceId', workspaceId).eq('userId', userId))
    const found = await rows.order('desc').paginate({ ...paginationOpts, numItems: Math.min(100, paginationOpts.numItems), maximumBytesRead: PAGE_BYTES })
    return { ...found, page: found.page.filter((row) => !row.deletedAt && rowInView(row, view, viewer)).map(browserFileSummary) }
  },
})

const FOLDERS_LIMIT = 500

/** Every folder in a view, however long ago it last changed, so a flood of new files can't push one out of sight. */
export const folders = query({
  args: { workspaceId: v.string(), view: v.union(v.literal('personal'), v.literal('workspace')) },
  handler: async (ctx, { workspaceId, view }) => {
    const { userId } = await requireNativeWorkspace(ctx, workspaceId)
    const { viewer } = await loadScopeContext(ctx, workspaceId, userId)
    const files = ctx.db.query('files')
    const rows = await (view === 'workspace'
      ? files.withIndex('by_workspaceId_scope_type', (q) => q.eq('workspaceId', workspaceId).eq('scope', 'workspace').eq('type', 'folder'))
      : files.withIndex('by_workspaceId_userId_type', (q) => q.eq('workspaceId', workspaceId).eq('userId', userId).eq('type', 'folder')))
      .order('desc').take(FOLDERS_LIMIT)
    return rows.filter((row) => !row.deletedAt && rowInView(row, view, viewer)).map(browserFileSummary)
  },
})

/** Most name matches returned at once. */
const SEARCH_LIMIT = 100

/** Files whose name matches, best first, in a view or in one of its folders, however many files it holds. */
export const search = query({
  args: {
    workspaceId: v.string(),
    view: v.union(v.literal('personal'), v.literal('workspace')),
    parentId: v.optional(v.string()),
    query: v.string(),
  },
  handler: async (ctx, { workspaceId, view, parentId, query: words }) => {
    const { userId } = await requireNativeWorkspace(ctx, workspaceId)
    const name = words.trim().slice(0, 200)
    if (!name) return []
    const { viewer } = await loadScopeContext(ctx, workspaceId, userId)
    const rows = await ctx.db.query('files').withSearchIndex('search_name', (q) => {
      const active = q.search('name', name).eq('workspaceId', workspaceId).eq('deletedAt', undefined)
      const seen = view === 'workspace' ? active.eq('scope', 'workspace') : active.eq('userId', userId)
      return parentId ? seen.eq('parentId', parentId) : seen
    }).take(SEARCH_LIMIT)
    return rows.filter((row) => rowInView(row, view, viewer)).map(browserFileSummary)
  },
})

/** One readable file with its inline text, or null when it is gone or the member lost access. */
export const get = query({
  args: { workspaceId: v.string(), fileId: v.id('files') },
  handler: async (ctx, { workspaceId, fileId }) => {
    const viewer = await viewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    const row = await getReadableRow(ctx, { row: await ctx.db.get(fileId), userId: viewer.userId, workspaceId })
    return row && !row.deletedAt ? browserFile(row) : null
  },
})

export const rename = mutation({
  args: { workspaceId: v.string(), fileId: v.id('files'), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, fileId, name }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    const trimmed = name.trim()
    if (!trimmed || trimmed.length > 255) throw new Error('INVALID_NAME')
    await updateFileFor(ctx, { userId: viewer.userId, workspaceId, fileId, name: trimmed })
    return null
  },
})

export const move = mutation({
  args: { workspaceId: v.string(), fileId: v.id('files'), parentId: v.union(v.id('files'), v.null()) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, fileId, parentId }) => {
    const viewer = await requireNativeWorkspace(ctx, workspaceId)
    await updateFileFor(ctx, { userId: viewer.userId, workspaceId, fileId, parentId })
    return null
  },
})

/** Files a thread produced or received, live, for the thread's Library: the viewer's own plus workspace-shared ones. */
export const forConversation = query({
  args: { workspaceId: v.string(), conversationId: v.string() },
  handler: async (ctx, { workspaceId, conversationId }) => {
    const viewer = await viewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    const rows = await listScopedRows(ctx, {
      userId: viewer.userId,
      workspaceId,
      view: undefined,
      fetchMine: async () => await ctx.db.query('files')
        .withIndex('by_workspaceId_userId_conversationId_updatedAt', (q) => q.eq('workspaceId', workspaceId).eq('userId', viewer.userId).eq('conversationId', conversationId))
        .order('desc').take(TREE_SCAN_LIMIT),
      fetchShared: async (ws) => (await ctx.db.query('files')
        .withIndex('by_workspaceId_scope_archivedAt', (q) => q.eq('workspaceId', ws).eq('scope', 'workspace').eq('archivedAt', undefined))
        .take(TREE_SCAN_LIMIT)).filter((row) => row.conversationId === conversationId),
    })
    return rows
      .filter((row) => !row.deletedAt && row.type === 'file')
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(browserFileSummary)
  },
})

/** Most file cards one message can ask about at once. */
const SUMMARY_IDS_LIMIT = 50

/**
 * Metadata for the files a chat message shows as cards, in the order asked. Ids the viewer cannot read, deleted files
 * and malformed ids are left out, so a card never renders for a file the member lost access to.
 */
export const summariesByIds = query({
  args: { workspaceId: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, { workspaceId, ids }) => {
    const viewer = await viewerOrNull(ctx, workspaceId)
    if (!viewer) return null
    const unique = [...new Set(ids)].slice(0, SUMMARY_IDS_LIMIT)
    const rows = await Promise.all(unique.map(async (id) => {
      const fileId = ctx.db.normalizeId('files', id)
      if (!fileId) return null
      const row = await getReadableRow(ctx, { row: await ctx.db.get(fileId), userId: viewer.userId, workspaceId })
      return row && !row.deletedAt && row.type === 'file' ? browserFileSummary(row) : null
    }))
    return rows.filter((row) => row !== null)
  },
})
