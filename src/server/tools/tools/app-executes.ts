import 'server-only'

import { unwrapPaginatedData } from '@/shared/api/pagination'
import { callInternalApi, callInternalApiGet, toolAuthBody } from './internal-api'
import { ROOM_PERSONAL_ITEM_ERROR, roomListScope } from './room-scope'
import type { OverlayToolsOptions } from './types'

/** Where an app opens in Overlay: Extensions > Apps, with the app open. */
export function appHref(appId: string): string {
  return `/app/tools?view=apps&id=${encodeURIComponent(appId)}`
}

async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch((_error) => ({})) as { error?: string }
  return body.error ?? fallback
}

export async function executeListApps(options: OverlayToolsOptions, input: { query?: string; scope?: 'personal' | 'workspace'; archived?: boolean }) {
  try {
    const view = input.archived ? 'archived' : roomListScope(options, input.scope)
    const res = await callInternalApiGet(
      `/api/v1/apps?limit=100${view ? `&view=${view}` : ''}`,
      options.accessToken, options.baseUrl, options.forwardCookie, options.serverSecret, options.userId, options.workspaceId,
    )
    if (!res.ok) return { success: false, error: await errorOf(res, 'Failed to list apps') }
    const rows = unwrapPaginatedData<{ _id: string; name: string; description?: string; scope?: string; updatedAt: number }>(await res.json())
    // The archived view spans Personal and Workspace; in a room others can read, only Workspace apps may be named.
    const archivedScope = input.archived ? roomListScope(options, input.scope) : undefined
    const query = input.query?.trim().toLowerCase()
    const apps = rows
      .filter(row => !archivedScope || (row.scope === 'workspace' ? 'workspace' : 'personal') === archivedScope)
      .filter(row => !query || `${row.name} ${row.description ?? ''}`.toLowerCase().includes(query))
      .map(row => ({ id: row._id, name: row.name, description: row.description ?? '', scope: row.scope ?? 'personal', updatedAt: row.updatedAt, url: appHref(row._id) }))
    return { success: true, apps }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to list apps' }
  }
}

export async function executeGetApp(options: OverlayToolsOptions, input: { appId: string }) {
  try {
    const res = await callInternalApiGet(
      `/api/v1/apps?appId=${encodeURIComponent(input.appId)}`,
      options.accessToken, options.baseUrl, options.forwardCookie, options.serverSecret, options.userId, options.workspaceId,
    )
    if (!res.ok) return { success: false, error: await errorOf(res, 'App not found') }
    const app = await res.json() as { _id: string; name: string; description?: string; html: string; scope?: string; version?: number }
    if (options.sharedRoom && app.scope !== 'workspace') return { success: false, error: ROOM_PERSONAL_ITEM_ERROR }
    return { success: true, app: { id: app._id, name: app.name, description: app.description ?? '', scope: app.scope ?? 'personal', version: app.version ?? 1, html: app.html, url: appHref(app._id) } }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to get app' }
  }
}

export async function executeSaveApp(
  options: OverlayToolsOptions,
  input: { name: string; description?: string; html: string; scope?: 'personal' | 'workspace' },
) {
  try {
    // In a room others can read, or a workspace automation, there is no person's Personal to save into.
    const scope = options.sharedRoom ? 'workspace' : (input.scope ?? 'personal')
    const res = await callInternalApi('/api/v1/apps', {
      name: input.name,
      description: input.description ?? '',
      html: input.html,
      scope,
      origin: 'agent',
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
      ...toolAuthBody(options),
    }, options.accessToken, options.baseUrl, { forwardCookie: options.forwardCookie })
    if (!res.ok) return { success: false, error: await errorOf(res, 'Failed to save app') }
    const { id } = await res.json() as { id: string }
    return { success: true, appId: id, scope, url: appHref(id), hint: 'Link the app for the person as [name](url), with url exactly as returned (it starts with /), so they can open it.' }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to save app' }
  }
}

export async function executeUpdateApp(
  options: OverlayToolsOptions,
  input: { appId: string; name?: string; description?: string; html?: string },
) {
  try {
    // In a workspace context only Workspace apps can be changed; reading it first applies the same check as get_app.
    if (options.sharedRoom) {
      const current = await executeGetApp(options, { appId: input.appId })
      if (!current.success) return current
    }
    const res = await callInternalApi('/api/v1/apps', { ...input, ...toolAuthBody(options) }, options.accessToken, options.baseUrl, {
      method: 'PATCH',
      forwardCookie: options.forwardCookie,
    })
    if (!res.ok) return { success: false, error: await errorOf(res, 'Failed to update app') }
    return { success: true, appId: input.appId, url: appHref(input.appId) }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to update app' }
  }
}
