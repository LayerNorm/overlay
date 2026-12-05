import {
  buildWorkspaceHandleHref,
  buildWorkspaceHref,
  chatViewScope,
  isWorkspaceManagementSettingsRoute,
  readWorkspacePathScope,
  readWorkspaceRouteDescriptor,
  SCOPED_WORKSPACE_SURFACES,
  workspaceMetadataForHref,
  type readWorkspaceRouteTarget,
} from '@/shared/workspaces/routing'
import { validateWorkspaceHandleAddress } from '@/shared/workspaces/handle-policy'
import { parsePanelScope, type PanelScope } from '@/shared/workspaces/panel-scope'

/** The parts of a workspace an address needs. Runs on the server (the signed-in landing) and in the browser. */
export type HrefWorkspace = { id: string; slug?: string | null; routingHandle?: string | null }

function scopeForWorkspaceHref(
  descriptor: NonNullable<ReturnType<typeof readWorkspaceRouteDescriptor>>,
  source: URL,
  explicitScope: PanelScope | undefined,
  currentScope: PanelScope,
): PanelScope {
  const pathScope = descriptor.scope ?? readWorkspacePathScope(source.pathname)
  const queryScope = parsePanelScope(source.searchParams.get('scope'))
  const view = source.searchParams.get('view')
  const legacyViewScope = descriptor.surface === 'agents' && (view === 'personal' || view === 'workspace')
    ? view
    : descriptor.surface === 'chat' ? chatViewScope(view) : null
  return explicitScope ?? pathScope ?? queryScope ?? legacyViewScope ?? currentScope
}

function isAddressableWorkspaceHref(
  descriptor: NonNullable<ReturnType<typeof readWorkspaceRouteDescriptor>>,
  source: URL,
): boolean {
  // An archived chat link names its workspace, so a pasted link or a reload opens it there and not in whichever
  // workspace happens to be active.
  return (SCOPED_WORKSPACE_SURFACES.has(descriptor.surface)
    || descriptor.surface === 'archived'
    || isWorkspaceManagementSettingsRoute(descriptor, source.searchParams))
    && source.searchParams.get('section') !== 'account'
}

export function buildWorkspaceHrefForContext({
  workspaceId,
  href,
  scope,
  target,
  currentScope,
  workspaces,
  activeWorkspace,
}: {
  workspaceId: string | null
  href: string
  scope?: PanelScope
  target: ReturnType<typeof readWorkspaceRouteTarget>
  currentScope: PanelScope
  workspaces: readonly HrefWorkspace[]
  activeWorkspace: HrefWorkspace | null
}): string {
  const source = new URL(href, 'https://workspace.invalid')
  const descriptor = readWorkspaceRouteDescriptor(source.pathname)
  if (!descriptor || !isAddressableWorkspaceHref(descriptor, source)) return href
  const effectiveScope = scopeForWorkspaceHref(descriptor, source, scope, currentScope)
  const id = workspaceId ?? (target?.kind === 'id' ? target.value : activeWorkspace?.id ?? null)
  const current = workspaceMetadataForHref({
    workspaceId,
    routeTarget: target,
    workspaces,
    activeWorkspace,
  })
  const routingHandle = current?.routingHandle
  if (routingHandle && validateWorkspaceHandleAddress(routingHandle).ok) {
    return buildWorkspaceHandleHref(routingHandle, href, effectiveScope)
  }
  if (!workspaceId && target?.kind === 'handle') return buildWorkspaceHandleHref(target.value, href, effectiveScope)
  if (id) {
    if (SCOPED_WORKSPACE_SURFACES.has(descriptor.surface)) source.searchParams.set('scope', effectiveScope)
    return buildWorkspaceHref(id, `${source.pathname}${source.search}${source.hash}`)
  }
  return href
}

