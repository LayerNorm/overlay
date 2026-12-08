import { NextRequest, NextResponse } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { scopeForbiddenResponse } from '@/server/app-api/scope-errors'
import { parseResourceScope, parseResourceView } from '@/shared/workspaces/resource-scope'

/**
 * /api/v1/apps: Extensions > Apps. Small single-file HTML apps that people and agents build, opened in Overlay.
 * GET lists (without HTML) or, with `appId`, returns one app with its HTML. POST creates, PATCH edits, DELETE removes.
 * Who may read, create and edit is enforced in Convex with the same Personal / Workspace rules as skills.
 */

function auth(context: AppApiRouteContext) {
  return { userId: context.auth.userId, workspaceId: context.workspace.workspace.id, serverSecret: getInternalApiSecret() }
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function appError(error: unknown, fallback: string): NextResponse {
  const scoped = scopeForbiddenResponse(error)
  if (scoped) return scoped
  const message = error instanceof Error ? error.message : ''
  const invalid = message.match(/APP_INVALID:([a-z_]+)/)?.[1]
  if (invalid) return NextResponse.json({ error: invalidMessage(invalid), code: 'app_invalid', reason: invalid }, { status: invalid === 'conflict' ? 409 : 400 })
  if (message.includes('Unauthorized')) return NextResponse.json({ error: 'App not found or not editable' }, { status: 404 })
  return NextResponse.json({ error: fallback }, { status: 500 })
}

function invalidMessage(reason: string): string {
  switch (reason) {
    case 'name_required': return 'name is required'
    case 'html_required': return 'html is required'
    case 'name_too_long': return 'name is too long (200 characters at most)'
    case 'html_too_long': return 'html is too long (500,000 characters at most)'
    case 'archived': return 'Restore this app before editing it'
    case 'conflict': return 'This app changed elsewhere; reload it and try again'
    default: return 'Invalid app'
  }
}

export async function GET(request: NextRequest, context: AppApiRouteContext) {
  try {
    const appId = request.nextUrl.searchParams.get('appId')
    if (appId) {
      const app = await convex.query('apps/apps:get', { ...auth(context), appId })
      return app ? NextResponse.json(app) : NextResponse.json({ error: 'App not found' }, { status: 404 })
    }
    const rows = await convex.query<unknown[]>('apps/apps:list', {
      ...auth(context),
      view: parseResourceView(request.nextUrl.searchParams.get('view')),
    })
    return NextResponse.json(rows ?? [])
  } catch (error) {
    return appError(error, 'Failed to fetch apps')
  }
}

export async function POST(request: NextRequest, context: AppApiRouteContext) {
  try {
    const body = Object.keys(context.parsedJson).length > 0 ? context.parsedJson : await request.json()
    const name = stringValue(body.name).trim()
    const html = stringValue(body.html)
    if (!name || !html.trim()) return NextResponse.json({ error: 'name and html are required' }, { status: 400 })
    const id = await convex.mutation<string>('apps/apps:create', {
      ...auth(context),
      name,
      html,
      description: stringValue(body.description),
      scope: parseResourceScope(body.scope),
      origin: body.origin === 'agent' ? 'agent' : 'user',
      ...(stringValue(body.conversationId) ? { conversationId: stringValue(body.conversationId) } : {}),
    }, { throwOnError: true })
    return NextResponse.json({ id })
  } catch (error) {
    return appError(error, 'Failed to create app')
  }
}

export async function PATCH(request: NextRequest, context: AppApiRouteContext) {
  try {
    const body = Object.keys(context.parsedJson).length > 0 ? context.parsedJson : await request.json()
    const appId = stringValue(body.appId)
    if (!appId) return NextResponse.json({ error: 'appId required' }, { status: 400 })
    await convex.mutation('apps/apps:update', {
      ...auth(context),
      appId,
      ...(typeof body.name === 'string' ? { name: body.name } : {}),
      ...(typeof body.description === 'string' ? { description: body.description } : {}),
      ...(typeof body.html === 'string' ? { html: body.html } : {}),
    }, { throwOnError: true })
    return NextResponse.json({ success: true })
  } catch (error) {
    return appError(error, 'Failed to update app')
  }
}

export async function DELETE(request: NextRequest, context: AppApiRouteContext) {
  try {
    const appId = request.nextUrl.searchParams.get('appId')
    if (!appId) return NextResponse.json({ error: 'appId required' }, { status: 400 })
    await convex.mutation('apps/apps:remove', { ...auth(context), appId }, { throwOnError: true })
    return NextResponse.json({ success: true })
  } catch (error) {
    return appError(error, 'Failed to delete app')
  }
}
