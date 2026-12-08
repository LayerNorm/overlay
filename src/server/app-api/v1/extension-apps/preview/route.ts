import { NextRequest } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { htmlPageHeaders } from '@/server/files/stored-content-headers'
import { APP_DRAFT_PREVIEW_HTML } from '@/shared/extension-apps/draft-preview'

/**
 * GET /api/v1/apps/preview: the empty page the editor's preview frame loads before it posts the unsaved draft. It has
 * the policy of a saved app opened as a page (scripts run, on an opaque origin), and holds no data of its own.
 */
export async function GET(_request: NextRequest, _context: AppApiRouteContext) {
  return new Response(APP_DRAFT_PREVIEW_HTML, { status: 200, headers: htmlPageHeaders('App preview.html') })
}
