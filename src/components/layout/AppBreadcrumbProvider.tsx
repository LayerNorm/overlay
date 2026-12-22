'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSyncExternalStore, type ReactNode } from 'react'
import { PanelLeft } from '@overlay/ui/icons'
import { Button } from '@overlay/ui/primitives'
import { AppBreadcrumbContext } from '@overlay/modules-react/shell'
import { usePageSubviews } from '@overlay/shell-react'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { resolveWorkspaceSurface } from '@/shared/workspaces/routing'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { useOptionalAppSettings } from '@/components/providers/AppSettingsProvider'
import { FLOATING_BUTTON } from './FloatingBar'
import { setNavigationOpen } from './sidebar/tour-navigation'
import { getSidebarCollapsedSnapshot, setStoredSidebarCollapsed, subscribeToSidebarCollapsed } from './sidebar/sidebarCollapsedStore'

const getServerCollapsed = () => false

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribeToSidebarCollapsed, getSidebarCollapsedSnapshot, getServerCollapsed)
}

/** Below `md` the sidebar is a drawer, and this opens it. */
export function OpenNavigationButton({ className = '' }: { className?: string }) {
  return (
    <Button variant="ghost" size="icon" data-open-navigation className={`${FLOATING_BUTTON} md:hidden ${className}`} aria-label="Open app navigation" onClick={() => setNavigationOpen(true)}>
      <PanelLeft size={18} aria-hidden />
    </Button>
  )
}

/** For a page without a header of its own; CSS hides it while a header shows the button. */
export function NavigationFallbackButton() {
  return <OpenNavigationButton className="navigation-fallback fixed left-3 top-3 z-20" />
}

/** The header's sidebar button: it opens the drawer on a narrow window and folds the panel on a wide one. */
export function ContextSidebarToggle() {
  const appSettings = useOptionalAppSettings()
  const collapsed = useSidebarCollapsed()
  return (
    <>
      <OpenNavigationButton />
      {appSettings?.settings.useSecondarySidebar === false ? null : (
        <Button variant="ghost" size="icon" className={`${FLOATING_BUTTON} hidden md:inline-flex`} aria-controls="app-context-sidebar" aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title="Toggle sidebar (⌘B)" onClick={() => setStoredSidebarCollapsed(!collapsed)}><PanelLeft size={18} aria-hidden /></Button>
      )}
    </>
  )
}

const PAGE_LABELS: Record<string, string> = {
  work: 'Work', agents: 'Agents', chat: 'Chats', files: 'Files', automations: 'Automations',
  tools: 'Extensions', settings: 'Settings', archived: 'Archived', activity: 'Activity',
  memories: 'Memories', notes: 'Notes', outputs: 'Outputs', admin: 'Admin',
}

const UNSCOPED_SURFACES = new Set(['settings', 'archived', 'memories'])

export function breadcrumbItems({
  page,
  scope,
  href,
  unscopedHref,
}: {
  page: string
  scope: PanelScope
  href: string
  unscopedHref: string
}) {
  if (UNSCOPED_SURFACES.has(page)) {
    return [{ label: 'Settings', href: unscopedHref }]
  }
  return [
    { label: scope === 'workspace' ? 'Workspace' : 'Personal', href },
    { label: PAGE_LABELS[page] ?? page, href },
  ]
}

export function AppBreadcrumbProvider({ children }: { children: ReactNode }) {
  const views = usePageSubviews()
  const pathname = usePathname() ?? '/app/chat'
  const scope = usePanelScope()
  const buildHref = useWorkspaceHref()
  const page = resolveWorkspaceSurface(pathname)
  const params = new URLSearchParams()
  if (page === 'chat') params.set('view', scope === 'workspace' ? 'workspace-chats' : 'personal')
  const route = `/app/${page}${params.size ? `?${params}` : ''}`
  const href = buildHref(null, route, scope)
  const unscopedHref = UNSCOPED_SURFACES.has(page) ? buildHref(null, '/app/settings') : href
  return (
    <AppBreadcrumbContext.Provider value={{
      items: breadcrumbItems({ page, scope, href, unscopedHref }),
      leading: <ContextSidebarToggle />,
      views,
      renderLink: (item, className) => <Link href={item.href!} className={className}>{item.label}</Link>,
    }}>
      {children}
    </AppBreadcrumbContext.Provider>
  )
}
