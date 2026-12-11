import { readWorkspaceRouteDescriptor } from '@/shared/workspaces/routing'

/** Settings is a dialog over the current page. This event opens it at a settings href. */
export const OPEN_SETTINGS_EVENT = 'overlay:open-settings'
/** Settings › Workspace › Billing with the plans open. */
export const UPGRADE_SETTINGS = '/app/settings?section=workspace&workspace_tab=billing&upgrade=1'

export type OpenSettingsDetail = { href: string }

/** `/app/settings`, `/app/w/<id>/settings` and `/w/<handle>/<scope>/settings`. */
export function isSettingsPathname(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  if (pathname === '/app/settings' || pathname === '/app/settings/') return true
  return readWorkspaceRouteDescriptor(pathname)?.surface === 'settings'
}

/**
 * The settings search (`section=…&workspace_tab=…`) for a same-origin settings href, or null when the href
 * goes anywhere else. `/account` stays a page of its own, so `section=account` is not a settings href here.
 */
export function settingsSearchFromHref(href: string, origin: string): string | null {
  let url: URL
  try {
    url = new URL(href, origin)
  } catch {
    return null
  }
  if (url.origin !== origin || !isSettingsPathname(url.pathname)) return null
  if (url.searchParams.get('section') === 'account') return null
  return url.searchParams.toString()
}

/** Opens the settings dialog. `href` is any settings href, such as `/app/settings?section=workspace`. */
export function openSettings(href = '/app/settings'): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<OpenSettingsDetail>(OPEN_SETTINGS_EVENT, { detail: { href } }))
}

/**
 * When the page under an open Settings dialog changes, the page it now stays open over, or null to close it.
 * `openedOn` '' adopts the next page. A direct visit to a workspace's settings URL (an agent's link, a Stripe
 * return) opens over that workspace's Agents page, which then redirects to the workspace's address
 * (`/app/w/<id>/agents` to `/w/<handle>/personal/agents`): while `landing`, an Agents page moving to another
 * Agents page is that redirect, not the person leaving. Any other new page closes Settings.
 */
export function settingsPageAfterNavigation(openedOn: string, landing: boolean, pathname: string): string | null {
  if (openedOn === '' || openedOn === pathname) return pathname
  if (landing && isAgentsPathname(openedOn) && isAgentsPathname(pathname)) return pathname
  return null
}

function isAgentsPathname(pathname: string): boolean {
  return /\/agents\/?$/.test(pathname)
}
