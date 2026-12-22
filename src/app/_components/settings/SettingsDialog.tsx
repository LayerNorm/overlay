'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ChevronRight, Settings, X } from 'lucide-react'
import { resolveOverlayAppShellConfig } from '@overlay/app-core'
import { resolveSettingsPanel } from '@overlay/app-core/settings-account'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@overlay/ui/primitives'
import { SelectionGlide } from '@overlay/shell-react'
import { FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { SettingsSectionSkeleton } from '@overlay/ui/feedback'
import { cn } from '@overlay/ui'
import overlayAppConfig from '@/overlay.config'
import { useAuth } from '@/contexts/AuthContext'
import { useAppSettings } from '@/components/providers/AppSettingsProvider'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useAuthorization } from '@/components/providers/AuthorizationProvider'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useChromeExtensionFrame } from '@/components/chrome/useChromeExtensionFrame'
import { chromeSettingsSections, desktopSettingsSections } from '@/components/desktop/desktop-settings-sections'
import { SETTINGS_SECTION_ICONS } from '@/components/layout/sidebar/appSidebarNav'
import { getSettingsSectionAuthorizationRequirement } from '@/shared/authorization/client-policy'
import { readWorkspaceRouteDescriptor } from '@/shared/workspaces/routing'
import { renderExtensionComponent } from '@/extensions/registry'
import { MemoriesLoadingState } from '@/features/knowledge/components/MemoriesLoadingState'
import { connectedAppHeader } from '@/features/settings/components/connected-apps/ConnectedAppsHub'
import { SettingsSectionContent, type MemoriesHeaderState } from './SettingsSectionContent'
import { SettingsLocationContext, type SettingsLocation } from '@/components/settings/settings-location-context'
import {
  isSettingsPathname,
  OPEN_SETTINGS_EVENT,
  settingsPageAfterNavigation,
  settingsSearchFromHref,
  type OpenSettingsDetail,
} from '@/shared/app/settings-location'

/** Settings sections this person can open here, in sidebar order. */
function useSettingsSections() {
  const { capabilities } = useOverlayCapabilities()
  const { user } = useAuth()
  const { allows } = useAuthorization()
  const desktop = useDesktopBridge()
  const inSidePanel = useChromeExtensionFrame()
  const appShell = useMemo(
    () => resolveOverlayAppShellConfig(overlayAppConfig, { capabilities }),
    [capabilities],
  )
  const sections = useMemo(
    () => [
      ...appShell.settingsSections,
      ...desktopSettingsSections(desktop?.info.capabilities),
      ...chromeSettingsSections(inSidePanel),
    ].filter((section) => !user || allows(getSettingsSectionAuthorizationRequirement(section.id))),
    [allows, appShell.settingsSections, desktop, inSidePanel, user],
  )
  return { appShell, sections }
}

/** Where a visit to a settings URL lands under the dialog: the page that was open, if it is in the same workspace. */
function settingsBackTo(settingsPath: string, lastPage: string | null): string {
  const target = readWorkspaceRouteDescriptor(settingsPath)
  const targetKey = target?.workspaceId ?? target?.handle ?? null
  if (lastPage) {
    const last = readWorkspaceRouteDescriptor(lastPage.split('?')[0]!)
    if (!targetKey || targetKey === (last?.workspaceId ?? last?.handle ?? null)) return lastPage
  }
  // A settings URL in another (or a new) workspace opens over that workspace's Agents page.
  return targetKey ? settingsPath.replace(/\/settings\/?$/, '/agents') : '/app'
}

/**
 * Hosts Settings as a dialog over whatever page is open. It opens from `openSettings()`, from any
 * same-origin link to a settings URL, and from a direct visit to one (an email, a Stripe or OAuth return):
 * then it takes the settings params and puts the URL back on the page that was open, or the app's landing page.
 */
export function SettingsDialogHost() {
  return (
    <Suspense fallback={null}>
      <SettingsDialogHostInner />
    </Suspense>
  )
}

type SettingsDialogState = { search: string; openedOn: string; landing?: boolean }

// The host unmounts while the workspace switches (`WorkspaceScopedContentBoundary` shows its fallback), as it does
// when a settings link opens another workspace. The open dialog is carried across that remount, for a few seconds
// only, so leaving the app shell with Settings open doesn't bring it back later.
const CARRY_MS = 10_000
let carriedDialog: { state: SettingsDialogState; at: number } | null = null

function takeCarriedDialog(): SettingsDialogState | null {
  const carried = carriedDialog
  carriedDialog = null
  return carried && Date.now() - carried.at < CARRY_MS ? carried.state : null
}

function SettingsDialogHostInner() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const router = useRouter()
  const { isAuthenticated } = useAuth()
  // `openedOn` is the page Settings opened over: leaving it closes Settings. '' adopts the next page (after /app redirects).
  // `landing` marks a direct visit to a settings URL, whose page underneath may still redirect.
  const [dialog, setDialog] = useState<SettingsDialogState | null>(takeCarriedDialog)
  const dialogRef = useRef(dialog)
  useEffect(() => { dialogRef.current = dialog }, [dialog])
  useEffect(() => () => {
    carriedDialog = dialogRef.current ? { state: dialogRef.current, at: Date.now() } : null
  }, [])
  // The last page that was not Settings, and where a visit to a settings URL goes back to.
  const [route, setRoute] = useState<{ key: string | null; lastPage: string | null; backTo: string | null }>(
    { key: null, lastPage: null, backTo: null },
  )

  const open = useCallback((search: string) => {
    setDialog({ search, openedOn: window.location.pathname })
  }, [])
  const close = useCallback(() => setDialog(null), [])

  // Adjusted while rendering when the route changes, so the dialog and the page underneath change together.
  const query = searchParams?.toString() ?? ''
  const routeKey = `${isAuthenticated ? 1 : 0}|${pathname}?${query}`
  if (pathname && routeKey !== route.key) {
    if (!isSettingsPathname(pathname)) {
      setRoute({ key: routeKey, lastPage: query ? `${pathname}?${query}` : pathname, backTo: null })
      if (dialog) {
        // Following a link out of Settings (a thread, a file) closes it.
        const openedOn = settingsPageAfterNavigation(dialog.openedOn, dialog.landing === true, pathname)
        setDialog(openedOn === null ? null : openedOn === dialog.openedOn ? dialog : { ...dialog, openedOn })
      }
    } else if (isAuthenticated && searchParams?.get('section') !== 'account') {
      const backTo = settingsBackTo(pathname, route.lastPage)
      setRoute({ key: routeKey, lastPage: route.lastPage, backTo })
      setDialog({ search: query, openedOn: backTo === route.lastPage ? backTo.split('?')[0]! : '', landing: true })
    } else {
      setRoute({ ...route, key: routeKey })
    }
  }

  useEffect(() => {
    if (route.backTo) router.replace(route.backTo, { scroll: false })
  }, [route.backTo, router])

  useEffect(() => {
    const onOpen = (event: Event) => {
      const href = (event as CustomEvent<OpenSettingsDetail>).detail?.href ?? '/app/settings'
      const nextSearch = settingsSearchFromHref(href, window.location.origin)
      if (nextSearch === null) router.push(href)
      else open(nextSearch)
    }
    // Capture phase, before Next's <Link> navigates: a prevented click is not followed.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(anchor instanceof HTMLAnchorElement)) return
      if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return
      const nextSearch = settingsSearchFromHref(anchor.href, window.location.origin)
      if (nextSearch === null) return
      event.preventDefault()
      open(nextSearch)
    }
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen)
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen)
      window.removeEventListener('click', onClick, true)
    }
  }, [open, router])

  const search = dialog?.search ?? null
  const settingsLocation = useMemo<SettingsLocation | null>(() => (search === null ? null : {
    params: new URLSearchParams(search),
    navigate: (href: string) => {
      const nextSearch = settingsSearchFromHref(href, window.location.origin)
      if (nextSearch === null) {
        setDialog(null)
        router.push(href)
        return
      }
      setDialog((current) => current && { ...current, search: nextSearch })
    },
  }), [router, search])

  if (!isAuthenticated) return null
  return (
    <Dialog open={settingsLocation !== null} onOpenChange={(next) => { if (!next) close() }}>
      {settingsLocation ? (
        <SettingsLocationContext.Provider value={settingsLocation}>
          <SettingsDialogContent location={settingsLocation} onClose={close} />
        </SettingsLocationContext.Provider>
      ) : null}
    </Dialog>
  )
}

function SettingsDialogContent({ location, onClose }: { location: SettingsLocation; onClose: () => void }) {
  const { appShell, sections } = useSettingsSections()
  const { capabilities } = useOverlayCapabilities()
  const { settings, isLoading, isSaving, updateSettings } = useAppSettings()
  const [memoriesHeader, setMemoriesHeader] = useState<MemoriesHeaderState | null>(null)
  const { params, navigate } = location

  const defaultSectionId = sections[0]?.id ?? 'general'
  const rawSection = params.get('section') ?? defaultSectionId
  const section = sections.some((entry) => entry.id === rawSection) ? rawSection : defaultSectionId
  const sectionLabel = sections.find((entry) => entry.id === section)?.label ?? 'General'
  const appHeader = connectedAppHeader(section, params.get('app'))
  const registeredPanel = resolveSettingsPanel(appShell.settingsPanels, section)
  const extensionSettingsPanel = renderExtensionComponent(
    registeredPanel?.componentKey,
    { settingsPanel: registeredPanel ?? undefined },
  )
  const fullBleed = section === 'memories'
  const order = sections.findIndex((entry) => entry.id === section)
  const [shown, setShown] = useState<{ order: number; motion?: 'up' | 'down' }>({ order })
  const [scrolled, setScrolled] = useState(false)
  if (shown.order !== order) {
    setShown({ order, motion: order < shown.order ? 'up' : 'down' })
    setScrolled(false)
  }
  const title = appHeader?.label ?? sectionLabel

  return (
    <DialogContent
      showCloseButton={false}
      aria-describedby={undefined}
      onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus() }}
      className={cn(
        'settings-panel flex outline-none! h-[min(700px,calc(100dvh-48px))] w-[min(1000px,calc(100vw-32px))] gap-0 overflow-hidden rounded-[22px] bg-(--settings-page) p-0',
        'max-sm:h-dvh max-sm:w-screen max-sm:flex-col max-sm:rounded-none max-sm:border-0',
      )}
    >
      <DialogDescription className="sr-only">Account, workspace and app settings</DialogDescription>
      <nav
        aria-label="Settings sections"
        className="shrink-0 overflow-auto border-(--soft-line) p-2 [scrollbar-width:none] max-sm:mr-13 sm:w-56 sm:border-r sm:py-3.5"
      >
        <DialogTitle className="px-2.5 pb-2.5 text-[17px] font-semibold text-(--foreground) max-sm:sr-only">Settings</DialogTitle>
        <SelectionGlide className="flex gap-0.5 sm:flex-col">
          {sections.map((entry) => {
            const Icon = SETTINGS_SECTION_ICONS[entry.id] ?? Settings
            const active = entry.id === section
            return (
              <Button
                key={entry.id}
                variant="ghost"
                size="sm"
                data-active={active || undefined}
                aria-current={active ? 'page' : undefined}
                onClick={() => navigate(`/app/settings?section=${encodeURIComponent(entry.id)}`)}
                className={cn(
                  'relative h-[34px] shrink-0 justify-start gap-2.5 rounded-[10px] px-2.5 text-[13px] font-[450] text-(--foreground) sm:w-full',
                  active && 'bg-(--surface-subtle)',
                )}
              >
                <Icon size={16} strokeWidth={1.75} className="text-(--muted)" />
                {entry.label}
              </Button>
            )
          })}
        </SelectionGlide>
      </nav>
      <Button variant="ghost" aria-label="Close settings" title="Close settings" onClick={onClose} className={`${FLOATING_BUTTON} absolute top-2.5 right-2.5 z-20`}>
        <X size={17} />
      </Button>
      <section className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className={cn('flex h-14 shrink-0 items-center justify-between gap-3 border-b border-transparent pr-16 pl-7 transition-colors max-sm:h-11 max-sm:px-4', scrolled && 'border-(--soft-line)')}>
          <h2 className="flex min-w-0 items-center gap-1.5 text-[17px] font-semibold text-(--foreground)">
            {appHeader?.parents.map((parent) => (
              <span key={parent.href} className="flex items-center gap-1.5">
                <Button variant="ghost" size="xs" className="-ml-1.5 px-1.5 text-[15px] font-normal text-(--muted)" onClick={() => navigate(parent.href)}>
                  {parent.label}
                </Button>
                <ChevronRight size={14} className="text-(--muted-light)" />
              </span>
            ))}
            <span className="truncate">{title}</span>
            {section === 'memories' && memoriesHeader && memoriesHeader.count > 0
              ? <span className="text-sm font-normal text-(--muted-light)">{memoriesHeader.count}</span>
              : null}
          </h2>
          {section === 'memories' && memoriesHeader?.actions
            ? <div className="flex shrink-0 items-center gap-2">{memoriesHeader.actions}</div>
            : null}
        </div>
        <div
          key={section}
          data-motion={shown.motion}
          onScroll={(event) => { if (event.target === event.currentTarget) setScrolled(event.currentTarget.scrollTop > 6) }}
          className={cn('settings-section min-h-0 flex-1', fullBleed ? 'overflow-hidden' : 'overflow-y-auto px-7 pt-1 pb-7 max-sm:px-4')}
        >
          <SettingsBody fullBleed={fullBleed}>
            {isLoading ? (
              fullBleed ? <MemoriesLoadingState /> : <SettingsSectionSkeleton rows={section === 'general' ? 3 : 1} />
            ) : (
              <SettingsSectionContent
                section={section}
                settings={settings}
                busy={isLoading || isSaving}
                billingEnabled={capabilities.billing}
                workspaceTabParam={params.get('workspace_tab')}
                updateSettings={updateSettings}
                onMemoriesHeaderStateChange={setMemoriesHeader}
                supportEmail={appShell.brand.supportEmail}
                registeredPanel={registeredPanel}
                sectionLabel={sectionLabel}
                extensionSettingsPanel={extensionSettingsPanel}
              />
            )}
          </SettingsBody>
        </div>
      </section>
    </DialogContent>
  )
}

function SettingsBody({ fullBleed, children }: { fullBleed: boolean; children: ReactNode }) {
  if (fullBleed) return <>{children}</>
  return <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">{children}</div>
}
