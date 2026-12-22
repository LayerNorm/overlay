'use client'
import { unstyledButton } from '@overlay/ui/control-reset'
import Image from 'next/image'
import Link from 'next/link'
import { Suspense, useEffect, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  User,
} from 'lucide-react'
import {
  FloatingMenu,
  SidebarMenuButton,
  Sheet,
  SheetContent,
  SheetTitle,
  Button,
} from '@overlay/ui/primitives'
import { SidebarListSkeleton } from '@overlay/ui/feedback'
import { DoubleSidebar, UnifiedSidebar, type DoubleSidebarProps } from '@overlay/shell-react'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { BrandLockup } from '@/components/brand/BrandLockup'
import { FilesInlinePanel } from '@/components/layout/AppSidebarInlinePanels'
import { AgentsInlinePanel, AgentsPanelSkeleton } from '@/components/layout/AppSidebarAgentsPanel'
import type {
  AppSidebarChatPanelContext,
  AppSidebarNavigateContext,
  AppSidebarWorkspaceAdapter,
} from '../appSidebarTypes'
import type { AgentsPanelView } from '@/components/layout/sidebar-nav'
import type { SecondaryPanelKind } from './appSidebarNav'

/** Default brand mark path. Custom brand configs keep rendering their image. */
const DEFAULT_BRAND_LOGO_SRC = '/assets/overlay-logo.png'

export function SelectedSidebar({ useSecondarySidebar = true, ...props }: DoubleSidebarProps & { useSecondarySidebar?: boolean }) {
  return useSecondarySidebar ? <DoubleSidebar {...props} /> : <UnifiedSidebar {...props} />
}

function BrandMark({ logoSrc, logoAlt, size, className }: {
  logoSrc: string
  logoAlt?: string
  size: number
  className?: string
}) {
  if (logoSrc !== DEFAULT_BRAND_LOGO_SRC) {
    return <Image src={logoSrc} alt={logoAlt ?? ''} width={size} height={size} className={className} />
  }
  return (
    <span className={className} style={{ display: 'inline-flex' }}>
      <OverlayMark size={size} label={logoAlt || 'Overlay'} />
    </span>
  )
}

function AccountMenuContent({ accountHeader, accountMenu }: {
  accountHeader?: ReactNode
  accountMenu: ReactNode
}) {
  return (
    <>
      {accountHeader ? <div className="mb-1 border-b border-(--border) px-1 pb-1">{accountHeader}</div> : null}
      {accountMenu}
    </>
  )
}

export function SidebarBrandLink({
  href,
  logoSrc,
  logoAlt,
  label,
  onNavigate,
  className,
  labelClassName,
  markOnly = false,
}: {
  href: string
  logoSrc: string
  logoAlt?: string
  label: string
  onNavigate: () => void
  className: string
  labelClassName: string
  markOnly?: boolean
}) {
  return (
    <Link href={href} aria-label={markOnly ? label : undefined} className={className} onClick={onNavigate}>
      {markOnly ? <BrandMark logoSrc={logoSrc} logoAlt={logoAlt} size={22} /> : logoSrc === DEFAULT_BRAND_LOGO_SRC && (label === 'Overlay' || label === 'overlay') ? (
        <BrandLockup className={labelClassName} />
      ) : (
        <>
          <BrandMark logoSrc={logoSrc} logoAlt={logoAlt} size={10} className="shrink-0" />
          <span className={labelClassName} style={{ fontFamily: 'var(--font-serif)' }}>
            {label}
          </span>
        </>
      )}
    </Link>
  )
}

export function SidebarRailBrand({
  collapsed,
  homeHref,
  logoSrc,
  logoAlt,
  label,
  onExpand,
  onCollapse,
}: {
  collapsed: boolean
  homeHref: string
  logoSrc: string
  logoAlt?: string
  label: string
  onExpand: () => void
  onCollapse: () => void
}) {
  if (collapsed) {
    // Collapsed, the rail is icon-only: the mark alone stands for the brand and
    // the wordmark returns with the expanded sidebar.
    return (
      <Button variant="ghost"
        type="button"
        onClick={onExpand}
        className={unstyledButton("group inline-flex h-10 w-full items-center justify-center rounded-md transition-colors hover:bg-(--surface-subtle)")}
        aria-label="Expand sidebar"
        title="Expand sidebar"
      >
        <BrandMark logoSrc={logoSrc} logoAlt={logoAlt} size={logoSrc === DEFAULT_BRAND_LOGO_SRC ? 20 : 10} className="shrink-0 group-hover:hidden" />
        <ChevronRight size={16} className="hidden text-(--foreground) group-hover:block" />
      </Button>
    )
  }
  return (
    <>
      <Link
        href={homeHref}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-1.5 transition-colors hover:bg-(--surface-subtle)"
        aria-label="Home"
        title="Home"
      >
        {logoSrc === DEFAULT_BRAND_LOGO_SRC && (label === 'Overlay' || label === 'overlay') ? (
          <BrandLockup className="text-lg text-(--foreground)" />
        ) : (
          <>
            <BrandMark logoSrc={logoSrc} logoAlt={logoAlt} size={10} className="shrink-0" />
            <span
              className="truncate text-lg font-medium tracking-tight text-(--foreground)"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              {label}
            </span>
          </>
        )}
      </Link>
      <Button variant="ghost"
        type="button"
        onClick={onCollapse}
        className={unstyledButton("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-(--muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--foreground)")}
        aria-label="Collapse sidebar"
        title="Collapse sidebar"
      >
        <ChevronLeft size={16} />
      </Button>
    </>
  )
}

/** Each panel's own loading state, so a panel that suspends shows one skeleton, not this and then its own. */
function PanelSkeleton({ panelKind, activityOnly }: { panelKind: SecondaryPanelKind; activityOnly: boolean }) {
  if (panelKind === 'agents') return <AgentsPanelSkeleton activityOnly={activityOnly} />
  if (panelKind === 'chat') return <SidebarListSkeleton rows={6} iconSize={12} className="mb-1 mt-0.5 py-0.5" />
  if (panelKind === 'automations') return <SidebarListSkeleton rows={3} icon="round" className="gap-px" />
  return <SidebarListSkeleton rows={7} className="gap-px" />
}

export function SecondaryPanelResourceList({
  panelKind,
  chatsView,
  agentsView,
  activeWorkspaceId,
  buildWorkspaceHref,
  renderChatPanel,
  renderAutomationsPanel,
  renderFilesPanel,
  renderAgentsPanel,
  onNavigate,
  activityOnly = false,
  section = false,
}: {
  panelKind: SecondaryPanelKind
  chatsView: string
  agentsView: AgentsPanelView
  activeWorkspaceId: string | null
  buildWorkspaceHref: (workspaceId: string, href: string) => string
  renderChatPanel?: (context: AppSidebarChatPanelContext) => ReactNode
  renderAutomationsPanel?: (context: AppSidebarNavigateContext) => ReactNode
  renderFilesPanel?: (context: AppSidebarNavigateContext) => ReactNode
  renderAgentsPanel?: (context: AppSidebarNavigateContext) => ReactNode
  onNavigate: () => void
  activityOnly?: boolean
  section?: boolean
}) {
  return (
    <Suspense fallback={<PanelSkeleton panelKind={panelKind} activityOnly={activityOnly} />}>
      {panelKind === 'chat' && renderChatPanel
        ? renderChatPanel({
          onNavigate,
          view: chatsView,
          section,
          activityOnly,
        })
        : null}
      {panelKind === 'files' || panelKind === 'notes' ? (
        renderFilesPanel
          ? renderFilesPanel({ onNavigate })
          : <FilesInlinePanel searchQuery="" onNavigate={onNavigate} />
      ) : null}
      {panelKind === 'agents' ? (
        renderAgentsPanel
          ? renderAgentsPanel({ onNavigate, activityOnly })
          : <AgentsInlinePanel
            workspaceId={activeWorkspaceId}
            baseHref={activeWorkspaceId ? buildWorkspaceHref(activeWorkspaceId, '/app/agents') : undefined}
            view={agentsView}
            onNavigate={onNavigate}
            activityOnly={activityOnly}
          />
      ) : null}
      {panelKind === 'automations' && renderAutomationsPanel
        ? renderAutomationsPanel({ onNavigate })
        : null}
    </Suspense>
  )
}

export function DesktopAccountSlot({
  menuRef,
  isGuestConfirmed,
  workspace,
  railExpanded,
  displayName,
  accountMenuOpen,
  onAccountMenuOpenChange,
  accountHeader,
  accountMenu,
  userAvatar,
  onSignIn,
}: {
  menuRef: { current: HTMLDivElement | null }
  isGuestConfirmed: boolean
  workspace: AppSidebarWorkspaceAdapter | undefined
  railExpanded: boolean
  displayName: string
  accountMenuOpen: boolean
  onAccountMenuOpenChange: (open: boolean) => void
  accountHeader?: ReactNode
  accountMenu: ReactNode
  userAvatar?: ReactNode
  onSignIn: () => void
}) {
  return (
    <div ref={menuRef} className="relative">
      {!isGuestConfirmed && workspace ? (
        workspace.renderSwitcher?.({
          compact: !railExpanded,
          onNavigate: () => {
            onAccountMenuOpenChange(false)
          },
          placement: 'footer',
          userLabel: displayName,
          accountHeader,
          accountMenu,
          userAvatar,
        })
      ) : (
        <DesktopAccountFallback
          menuRef={menuRef}
          isGuestConfirmed={isGuestConfirmed}
          railExpanded={railExpanded}
          displayName={displayName}
          accountMenuOpen={accountMenuOpen}
          onAccountMenuOpenChange={onAccountMenuOpenChange}
          accountHeader={accountHeader}
          accountMenu={accountMenu}
          userAvatar={userAvatar}
          onSignIn={onSignIn}
        />
      )}
    </div>
  )
}

function DesktopAccountFallback({
  menuRef,
  isGuestConfirmed,
  railExpanded,
  displayName,
  accountMenuOpen,
  onAccountMenuOpenChange,
  accountHeader,
  accountMenu,
  userAvatar,
  onSignIn,
}: {
  menuRef: { current: HTMLDivElement | null }
  isGuestConfirmed: boolean
  railExpanded: boolean
  displayName: string
  accountMenuOpen: boolean
  onAccountMenuOpenChange: (open: boolean) => void
  accountHeader?: ReactNode
  accountMenu: ReactNode
  userAvatar?: ReactNode
  onSignIn: () => void
}) {
  const label = railExpanded ? (
    <span className="min-w-0 flex-1 truncate text-left text-sm">{displayName}</span>
  ) : null
  if (!isGuestConfirmed) {
    return (
      <>
        <FloatingMenu
          aria-label="Account"
          trigger={
            <SidebarMenuButton
              size="lg"
              type="button"
              className={railExpanded ? 'gap-2.5 px-3' : 'justify-center px-0'}
              aria-label="Account menu"
              aria-expanded={accountMenuOpen}
              title={displayName}
            >
              {userAvatar ?? <User size={15} className="shrink-0" />}
              {label}
            </SidebarMenuButton>
          }
          anchorRef={menuRef}
          open={accountMenuOpen}
          onOpenChange={onAccountMenuOpenChange}
          side="top"
          className="w-64"
        >
          <AccountMenuContent accountHeader={accountHeader} accountMenu={accountMenu} />
        </FloatingMenu>
      </>
    )
  }
  return (
    <SidebarMenuButton
      size="lg"
      type="button"
      onClick={onSignIn}
      className={railExpanded ? 'gap-2.5 px-3' : 'justify-center px-0'}
      aria-label="Sign in"
      title="Sign in"
    >
      <User size={15} className="shrink-0" />
      {railExpanded ? (
        <span className="min-w-0 flex-1 truncate text-left text-sm">Sign in</span>
      ) : null}
    </SidebarMenuButton>
  )
}

const DESKTOP_SIDEBAR_QUERY = '(min-width: 768px)'

export function subscribeToDesktopSidebarViewport(onChange: () => void) {
  const viewport = window.matchMedia(DESKTOP_SIDEBAR_QUERY)
  viewport.addEventListener('change', onChange)
  return () => viewport.removeEventListener('change', onChange)
}

export function getDesktopSidebarViewportSnapshot() {
  return window.matchMedia(DESKTOP_SIDEBAR_QUERY).matches
}

const getServerDesktopSidebarViewport = () => false

/** The narrow layout's navigation, over a dimmed page. Tapping outside or Escape closes it. */
export function MobileDrawer({ open, hidden, onClose, children }: {
  open: boolean
  hidden: boolean
  onClose: () => void
  children?: ReactNode
}) {
  const isDesktop = useSyncExternalStore(subscribeToDesktopSidebarViewport, getDesktopSidebarViewportSnapshot, getServerDesktopSidebarViewport)
  useEffect(() => {
    if (isDesktop && open) onClose()
  }, [isDesktop, open, onClose])

  // CSS hiding interrupts Sheet's exit animation and can strand its focus/aria-hidden locks.
  if (isDesktop) return null

  return (
    <Sheet open={open && !hidden} onOpenChange={(nextOpen) => { if (!nextOpen) onClose() }}>
      <SheetContent
        side="left"
        data-sidebar-drawer
        showCloseButton={false}
        overlayClassName="z-50 bg-black/25 md:hidden"
        className="z-50 w-[300px] max-w-[86vw] gap-0 overflow-hidden rounded-r-[18px] border-0 p-0 shadow-[0_20px_60px_rgba(0,0,0,0.2)] md:hidden"
        aria-describedby={undefined}
      >
        <SheetTitle className="sr-only">App navigation</SheetTitle>
        {children}
        <div data-mobile-tour-host />
      </SheetContent>
    </Sheet>
  )
}
