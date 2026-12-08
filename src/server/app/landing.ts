import 'server-only'
import { DEFAULT_OVERLAY_NAVIGATION, sidebarLandingHref, type AppSettings } from '@overlay/app-core'
import { ROOT_APP_FALLBACK_DESTINATION } from '@/shared/auth/root-entry'
import { logger } from '@/server/observability/logger'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { getOverlayServerContext } from '@/server/bootstrap'
import { toWorkspaceSummaryWithRoutingHandle } from '@/server/app-api/v1/workspaces/presentation'
import { buildWorkspaceHrefForContext } from '@/shared/workspaces/workspace-href'
import { parsePanelScope } from '@/shared/workspaces/panel-scope'

/** The first page in the person's sidebar, or Agents when they never arranged it or the read fails. */
async function sidebarLanding(userId: string): Promise<string> {
  try {
    const settings = await convex.query<AppSettings>('platform/uiSettings:getByServer', {
      userId,
      serverSecret: getInternalApiSecret(),
    })
    return sidebarLandingHref(DEFAULT_OVERLAY_NAVIGATION, settings?.sidebarPinnedPageIds, ROOT_APP_FALLBACK_DESTINATION)
  } catch (error) {
    logger.warn('[landing] could not read sidebar settings; landing on Agents', { error })
    return ROOT_APP_FALLBACK_DESTINATION
  }
}

/**
 * Where a signed-in person lands, as the final workspace address, so the browser makes one request instead of
 * rendering `/app`, redirecting to the page and then to its workspace address. `landingScope` is the scope the app
 * last showed (the `overlay_landing_scope` cookie); without it the page stays unscoped and the app picks the scope.
 */
export async function resolveSignedInLandingHref(userId: string, landingScope: string | undefined): Promise<string> {
  const scope = parsePanelScope(landingScope)
  const service = getOverlayServerContext().workspaceService
  const [page, access] = await Promise.all([
    sidebarLanding(userId),
    scope
      ? service.resolveActiveWorkspace(userId).catch((error: unknown) => {
        logger.warn('[landing] could not resolve the active workspace; the app will pick it', { error })
        return null
      })
      : Promise.resolve(null),
  ])
  if (!scope || !access) return page
  const workspace = await toWorkspaceSummaryWithRoutingHandle(service, userId, access)
  return buildWorkspaceHrefForContext({
    workspaceId: null,
    href: page,
    target: null,
    currentScope: scope,
    workspaces: [workspace],
    activeWorkspace: workspace,
  })
}
