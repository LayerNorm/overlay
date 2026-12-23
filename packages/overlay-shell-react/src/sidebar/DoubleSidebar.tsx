'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Bell, Plus, Search } from '@overlay/ui/icons'
import { cn } from '@overlay/ui'
import { Button, PanelResizeHandle, Sidebar, SidebarContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, Swap } from '@overlay/ui/primitives'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { useShellAdapter } from '../adapter'
import type { PrimaryRailItem, SecondaryPanelNav } from '../types'
import { PageSections } from './PageSections'
import { SelectionGlide } from './SelectionGlide'
import { SettingsSidebarNav } from './SettingsSidebarNav'
import { orderSidebarItems } from './CustomizeSidebarDialog'
import { ModeSwitch } from './ModeSwitch'
import type { PanelScope } from '../types'
import { groupMoreItems, MoreMenu, NavRow, scopeChildren, useCollapseShortcut, usePublishedSubviews, type UnifiedSidebarProps } from './UnifiedSidebar'

const MORE_GROUPS = [{ ids: ['files', 'extensions', 'automations'] }]

export function selectDoubleSidebarItem(item: PrimaryRailItem, collapsed: boolean, onCollapsedChange: (collapsed: boolean) => void) {
  if (item.disabled) return
  if (item.active && item.id !== 'chat') {
    onCollapsedChange(!collapsed)
    return
  }
  onCollapsedChange(false)
  item.onSelect()
}

function PanelViews({ nav, scope }: Pick<UnifiedSidebarProps, 'scope'> & { nav: SecondaryPanelNav }) {
  const rows = scopeChildren(nav, scope)
  return (
    <SidebarMenu className="px-2 pb-2">
      {rows.map((row) => {
        const Icon = nav.pendingId === row.id ? Loader2 : row.icon
        return (
          <SidebarMenuItem key={row.id}>
            <SidebarMenuButton
              isActive={(nav.activeChildId ?? nav.activeId) === row.id}
              disabled={row.locked}
              onClick={() => nav.onSelect(row.id)}
              className="h-[34px] rounded-lg px-2.5"
            >
              {Icon ? <Icon aria-hidden className={nav.pendingId === row.id ? 'animate-spin' : 'text-(--muted)'} /> : null}
              <span className="min-w-0 flex-1 truncate">{row.label}</span>
              {row.badgeCount ? <span className="text-xs text-(--muted)">{row.badgeCount}</span> : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

export interface DoubleSidebarProps extends UnifiedSidebarProps {
  title: string
  panelId?: string
  themePreset?: string
  railBrand: ReactNode
}

const ignoreResizing = () => {}

/** One button of the header's bubble. */
function HeaderButton({ label, name = label, pressed, onClick, children }: { label: string; name?: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <DelayedTooltip label={label} side="bottom">
      <Button variant="ghost" size="icon" type="button" aria-label={name} aria-pressed={pressed} onClick={onClick}>{children}</Button>
    </DelayedTooltip>
  )
}

/** The panel's title, with activity, search and the section's New button together in one bubble. */
export function PanelHeader({ title, activityOnly, onToggleActivity, onSearch, panelAction, className }: Pick<DoubleSidebarProps, 'title' | 'activityOnly' | 'onToggleActivity' | 'onSearch' | 'panelAction' | 'className'>) {
  return (
    <div className={cn('flex h-16 min-h-16 items-center gap-2 pl-4 pr-3', className)}>
      <div className="relative min-w-0 flex-1">
        <Swap id={title} axis="y" position={0} distance={8}>
          <h2 className="truncate text-base font-semibold capitalize tracking-[-0.01em]">{title}</h2>
        </Swap>
      </div>
      {onToggleActivity || onSearch || panelAction ? (
        <div className="glass-group floating-glass" role="group" aria-label={`${title} actions`}>
          {onToggleActivity ? <HeaderButton label="Show activity only" pressed={Boolean(activityOnly)} onClick={onToggleActivity}><Bell size={18} aria-hidden /></HeaderButton> : null}
          {onSearch ? <HeaderButton label="Search" name={`Search ${title.toLowerCase()}`} onClick={onSearch}><Search size={18} aria-hidden /></HeaderButton> : null}
          {panelAction ? <HeaderButton label={panelAction.label} onClick={panelAction.onClick}><Plus size={18} aria-hidden /></HeaderButton> : null}
        </div>
      ) : null}
    </div>
  )
}

/** The open section's own list: settings pages, or its views and items. */
export function PanelBody({ title, items, panelKind, panelNav, scope, sectionActions, renderSection, sectionRows, settingsGroups, children }: Pick<DoubleSidebarProps, 'title' | 'items' | 'panelKind' | 'panelNav' | 'scope' | 'sectionActions' | 'renderSection' | 'sectionRows' | 'settingsGroups' | 'children'>) {
  const settingsNav = panelKind === 'settings' ? panelNav : undefined
  const scopedNav = settingsNav ? undefined : panelNav
  const grouped = panelKind === 'chat' || panelKind === 'work'
  const place = items.findIndex((item) => item.active)
  return (
    <Swap id={`scope:${scope}`} axis="x" position={scope === 'personal' ? 1 : 0}>
    <Swap id={`page:${title}`} axis="y" position={place}>
    <SelectionGlide>
      {settingsNav ? <SettingsSidebarNav nav={settingsNav} collapsed={false} onBack={items.find((item) => item.id === 'settings-close')?.onSelect} settingsGroups={settingsGroups} /> : (
        <>
          {scopedNav && panelKind !== 'chat' ? <PanelViews nav={scopedNav} scope={scope} /> : null}
          {grouped ? (
            <PageSections nav={scopedNav} rows={panelKind === 'work' ? sectionRows ?? [] : scopeChildren(scopedNav, scope)} title={panelKind === 'chat' ? 'Recents' : title} sectionActions={sectionActions} renderSection={renderSection}>
              {children}
            </PageSections>
          ) : <div className="px-2">{children}</div>}
        </>
      )}
    </SelectionGlide>
    </Swap>
    </Swap>
  )
}

/** The rail stays mounted and usable while only the contextual panel collapses. */
export function DoubleSidebar({
  railBrand, title, collapsed, onCollapsedChange, items, footerItems = [], panelKind,
  panelNav, panelAction, sectionActions, renderSection, sectionRows, onSearch, activityOnly, onToggleActivity, scope,
  modeSwitch = true, account, setup, keyboardShortcut = false, resizable = false, settingsGroups, customization, children,
  className, panelId, themePreset,
}: DoubleSidebarProps) {
  const { rememberScope } = useShellAdapter()
  const [width, setWidth] = useState(272)
  const railRef = useRef<HTMLElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const panelHadFocusRef = useRef(false)
  const settingsNav = panelKind === 'settings' ? panelNav : undefined
  const scopedNav = settingsNav ? undefined : panelNav
  // The mode applies to every section; Settings has no scoped nav, so it only remembers the choice.
  const changeScope = (next: PanelScope) => {
    if (next === scope) return
    if (scopedNav) scopedNav.onSelect(next)
    else rememberScope(next)
  }
  const setCollapsed = (next: boolean) => {
    if (next && panelRef.current?.contains(document.activeElement)) panelHadFocusRef.current = true
    onCollapsedChange(next)
  }
  const select = (item: PrimaryRailItem) => ({
    ...item,
    onSelect: () => selectDoubleSidebarItem(item, collapsed, setCollapsed),
  })
  const destinations = items.filter((item) => item.id !== 'settings-close').map(select)
  const moreGroups = groupMoreItems(destinations, customization ? [{ ids: customization.more }] : MORE_GROUPS)
  const moreIds = new Set(moreGroups.flatMap((group) => group.items.map((item) => item.id)))
  const railDestinations = customization ? orderSidebarItems(destinations, customization.pinned) : destinations.filter((item) => !moreIds.has(item.id))
  useCollapseShortcut(keyboardShortcut, collapsed, setCollapsed)
  usePublishedSubviews(panelKind, scopedNav, scope)
  useEffect(() => {
    if (collapsed) {
      const panelHasFocus = panelHadFocusRef.current || panelRef.current?.contains(document.activeElement)
      if (panelHasFocus) {
        const headerToggle = panelId
          ? Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-controls]'))
            .find((button) => button.getAttribute('aria-controls') === panelId && !panelRef.current?.contains(button))
          : undefined
        const railLink = railRef.current?.querySelector<HTMLAnchorElement>('nav a[href]')
        ;(headerToggle ?? railLink)?.focus()
      }
      panelHadFocusRef.current = false
    }
  }, [collapsed, panelId])

  return (
    <div data-double-sidebar data-shell-preset={themePreset} className={cn('double-sidebar flex h-full shrink-0', className)}>
      <Sidebar ref={railRef} aria-label="Primary navigation" className="double-sidebar-rail w-[60px] overflow-visible border-0 bg-transparent px-2.5 pb-1.5 pt-[13px]">
        <div className="mb-1 flex size-10 shrink-0 items-center justify-center">{railBrand}</div>
        <SidebarContent className="overflow-visible">
          <nav aria-label="Primary">
            <SelectionGlide>
              <SidebarMenu className="gap-1">
                {railDestinations.map((item) => (
                  <NavRow key={item.id} item={item} collapsed />
                ))}
                <MoreMenu groups={moreGroups} collapsed items={destinations} customization={customization} />
              </SidebarMenu>
            </SelectionGlide>
          </nav>
          {modeSwitch ? <ModeSwitch scope={scope} onChange={changeScope} /> : null}
        </SidebarContent>
        <div className="mt-auto flex flex-col gap-1">
          <SidebarMenu className="gap-1">{footerItems.map((item) => <NavRow key={item.id} item={item} collapsed />)}</SidebarMenu>
          {setup}
          {account}
        </div>
      </Sidebar>
      <Sidebar
        ref={panelRef}
        id={panelId}
        aria-label={`${title} sidebar`}
        aria-hidden={collapsed}
        inert={collapsed}
        data-collapsed={collapsed}
        style={{ '--context-sidebar-width': `${width}px` } as CSSProperties}
        className={cn('double-sidebar-panel overflow-visible border-0 bg-transparent', collapsed ? 'invisible w-0 opacity-0' : 'w-(--context-sidebar-width) opacity-100')}
      >
        <div className="context-panel relative flex h-full min-h-0 flex-col overflow-hidden rounded-[inherit]" data-grouped={panelKind === 'chat' || panelKind === 'work' || undefined}>
          <div aria-hidden className="floating-veil z-20" />
          <PanelHeader className="absolute inset-x-0 top-0 z-20" title={title} activityOnly={activityOnly} onToggleActivity={onToggleActivity} onSearch={onSearch} panelAction={panelAction} />
          <SidebarContent className="pb-3">
            {/* The list starts below the header and scrolls under it. */}
            <div aria-hidden className="h-(--panel-top) shrink-0" />
            <PanelBody title={title} items={items} panelKind={panelKind} panelNav={panelNav} scope={scope} sectionActions={sectionActions} renderSection={renderSection} sectionRows={sectionRows} settingsGroups={settingsGroups}>
              {children}
            </PanelBody>
          </SidebarContent>
        </div>
        {resizable && !collapsed ? <PanelResizeHandle edge="right" placement="outside" width={width} onResize={setWidth} onResizingChange={ignoreResizing} livePreview minWidth={220} maxWidth={360} label="Resize contextual sidebar" /> : null}
      </Sidebar>
    </div>
  )
}
