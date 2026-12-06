import { NextRequest } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { htmlPageHeaders } from '@/server/files/stored-content-headers'

/**
 * GET /api/v1/apps/:appId/page: the app as a page of its own, for the in-app frame. It gets the same policy as an
 * HTML file opened as a page: its inline scripts run, but on an opaque origin (no cookies, same-origin APIs, top
 * navigation, popups or downloads).
 */
export async function GET(_request: NextRequest, context: AppApiRouteContext) {
  const { appId } = await context.params as { appId: string }
  const app = await convex.query<{ name: string; html: string } | null>('apps/apps:get', {
    appId,
    userId: context.auth.userId,
    // Not pinned to the request's workspace: a frame request carries no workspace header. Convex still checks that the
    // viewer may read the app (theirs, or shared with a workspace they are an active member of).
    serverSecret: getInternalApiSecret(),
  })
  if (!app) return Response.json({ error: 'Not found' }, { status: 404 })
  return new Response(app.html, { status: 200, headers: htmlPageHeaders(`${app.name}.html`) })
}
