'use client'

import { Fragment, useEffect, useState, type ReactNode, type CSSProperties } from 'react'
import { Bell, ChevronRight, Ellipsis, Loader2, PanelLeft, Pin, Search, SlidersHorizontal } from 'lucide-react'
import {
  Button,
  PanelResizeHandle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  type SidebarResourceAction,
} from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import { cn } from '@overlay/ui'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { useShellAdapter } from '../adapter'
import type { InlineNavItem, PanelScope, PrimaryRailItem, SecondaryPanelNav } from '../types'
import { publishPageSubviews } from './pageSubviewStore'
import { SettingsSidebarNav } from './SettingsSidebarNav'
import { PageSections, badgeLabel } from './PageSections'
import { CustomizeSidebarDialog, orderSidebarItems, type SidebarCustomization } from './CustomizeSidebarDialog'
import { MODE_OPTIONS } from './ModeSwitch'

type MoreGroup = { label?: string; ids: readonly string[] }
type MoreItemGroup = { label?: string; items: readonly PrimaryRailItem[] }

const DEFAULT_MORE_GROUPS: ReadonlyArray<MoreGroup> = [{ ids: ['files', 'extensions'] }]

export function groupMoreItems(
  items: readonly PrimaryRailItem[],
  groups: ReadonlyArray<MoreGroup>,
): ReadonlyArray<MoreItemGroup> {
  const itemsById = new Map(items.map((item) => [item.id, item] as const))
  return groups
    .map((group) => ({
      label: group.label,
      items: group.ids.flatMap((id) => {
        const item = itemsById.get(id)
        return item ? [item] : []
      }),
    }))
    .filter((group) => group.items.length > 0)
}

/** Pages whose subviews are different views of one page, so they become header tabs. */
const TAB_PANEL_KINDS = new Set(['work', 'files', 'notes', 'tools'])


/** Sidebar page tooltips open beside the row, so they never cover the icon or its neighbours. */
function SideTooltip({ label, children }: { label?: string; children: ReactNode }) {
  if (!label) return children
  return (
    <DelayedTooltip label={label} side="right" sideOffset={8} className="flex w-full">
      {children}
    </DelayedTooltip>
  )
}

/** A quiet sign on a page's icon: orange when something waits for an answer, gray for unread messages. */
export function PageDot({ item, inline = false }: { item: Pick<PrimaryRailItem, 'attention' | 'badgeCount'>; inline?: boolean }) {
  if (!item.attention && !item.badgeCount) return null
  return <i aria-hidden className="page-dot" data-inline={inline || undefined} data-tone={item.attention ? 'ask' : 'unread'} />
}

/**
 * One sidebar page. Its tooltip names the page when the rail is collapsed and adds the shortcut when it is not;
 * `tooltip={false}` drops it where the name is already in view, as in the More menu.
 */
export function NavRow({ item, collapsed, action, tooltip = true }: { item: PrimaryRailItem; collapsed: boolean; action?: ReactNode; tooltip?: boolean }) {
  const { Link } = useShellAdapter()
  const Icon = item.pending ? Loader2 : item.icon
  const content = (
    <>
      <Icon aria-hidden className={item.pending ? 'animate-spin' : undefined} />
      {collapsed ? null : <span>{item.label}</span>}
      {collapsed || !item.badgeCount ? <PageDot item={item} inline={!collapsed} /> : null}
    </>
  )
  const tooltipLabel = tooltip ? (collapsed ? item.label : item.title) : undefined
  const shared = {
    isActive: item.active,
    size: 'lg' as const,
    'aria-current': item.active ? ('page' as const) : undefined,
    'data-tour': item.dataTour,
    className: collapsed ? 'relative justify-center px-0' : '[&>svg]:mx-1',
  }
  const name = item.attention ? `${item.label}, needs your answer` : item.label
  return (
    <SidebarMenuItem>
      <SideTooltip label={tooltipLabel}>
      {item.href && !item.disabled ? (
        <SidebarMenuButton asChild {...shared}>
          <Link
            href={item.href}
            aria-label={name}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              item.onSelect()
            }}
          >
            {content}
          </Link>
        </SidebarMenuButton>
      ) : (
        <SidebarMenuButton {...shared} disabled={item.disabled} aria-label={name} onClick={item.onSelect}>
          {content}
        </SidebarMenuButton>
      )}
      </SideTooltip>
      {item.badgeCount && !collapsed ? <SidebarMenuBadge>{badgeLabel(item.badgeCount)}</SidebarMenuBadge> : null}
      {action}
    </SidebarMenuItem>
  )
}

/**
 * More pages. Opens on click (or Enter), never on hover. Its rows show their names, so they have no tooltips. With
 * `customization`, each row can be pinned to the sidebar and the menu ends with Customize.
 */
export function MoreMenu({ groups, collapsed, items, customization }: {
  groups: ReadonlyArray<MoreItemGroup>
  collapsed: boolean
  /** Every page, for the Customize dialog. */
  items?: readonly PrimaryRailItem[]
  customization?: SidebarCustomization
}) {
  const [open, setOpen] = useState(false)
  const [customizing, setCustomizing] = useState(false)
  if (groups.length === 0 && !customization) return null
  const activeItem = groups.flatMap((group) => group.items).find((item) => item.active)
  const label = 'More'
  return (
    <SidebarMenuItem>
      <Popover open={open} onOpenChange={setOpen}>
        <SideTooltip label={collapsed && !open ? label : undefined}>
          <PopoverTrigger asChild>
            <SidebarMenuButton
              size="lg"
              isActive={Boolean(activeItem)}
              aria-label={label}
              data-tour="nav-more"
              className={collapsed ? 'justify-center px-0' : '[&>svg]:mx-1'}
            >
              <Ellipsis aria-hidden />
              {collapsed ? null : (
                <>
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <ChevronRight aria-hidden className="text-(--muted-light)" />
                </>
              )}
            </SidebarMenuButton>
          </PopoverTrigger>
        </SideTooltip>
        <PopoverContent
          side="right"
          align="start"
          sideOffset={8}
          className={customization ? 'w-52 p-1' : 'w-48 p-1'}
        >
          <SidebarMenu>
            {groups.map((group, index) => (
              <Fragment key={`${group.label ?? 'group'}-${index}`}>
                {group.label ? (
                  <SidebarMenuItem>
                    <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                  </SidebarMenuItem>
                ) : null}
                {group.items.map((item) => (
                  <NavRow
                    key={item.id}
                    item={{ ...item, onSelect: () => { setOpen(false); item.onSelect() } }}
                    collapsed={false}
                    tooltip={false}
                    action={customization ? (
                      <SidebarMenuAction
                        showOnHover
                        title="Pin to sidebar"
                        aria-label={`Pin ${item.label} to sidebar`}
                        className="right-1.5"
                        onClick={() => customization.onMove(item.id, 'pinned', customization.pinned.length)}
                      >
                        <Pin aria-hidden />
                      </SidebarMenuAction>
                    ) : undefined}
                  />
                ))}
              </Fragment>
            ))}
            {customization ? (
              <>
                {groups.length === 0 ? <li className="px-3 py-2 text-xs text-(--muted-light)">Every page is pinned to the sidebar.</li> : null}
                <li role="separator" className="-mx-1 my-1 h-px bg-(--border)" />
                <SidebarMenuItem>
                  <SidebarMenuButton size="lg" className="text-(--muted) [&>svg]:mx-1" onClick={() => { setOpen(false); setCustomizing(true) }}>
                    <SlidersHorizontal aria-hidden />
                    <span>Customize</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            ) : null}
          </SidebarMenu>
        </PopoverContent>
      </Popover>
      {customization && items ? <CustomizeSidebarDialog items={items} customization={customization} open={customizing} onOpenChange={setCustomizing} /> : null}
    </SidebarMenuItem>
  )
}

/** The Workspace | Personal switch for the single-sidebar layout, which has no rail (see `RailModeSwitch`). */
export function ScopeToggle({
  scope,
  onChange,
}: {
  scope: PanelScope
  onChange: (scope: PanelScope) => void
}) {
  return (
    <div role="radiogroup" aria-label="Mode" className="mx-2 mb-2 grid grid-cols-2 gap-0.5 rounded-lg bg-(--surface-subtle) p-0.5">
      {MODE_OPTIONS.map((option) => (
        <Button
          key={option.id}
          variant="ghost"
          type="button"
          role="radio"
          aria-checked={scope === option.id}
          onClick={() => onChange(option.id)}
          className={unstyledButton(cn(
            'h-7 w-full rounded-md text-xs font-medium transition-colors',
            scope === option.id
              ? 'bg-(--surface-elevated) text-(--foreground) shadow-sm'
              : 'text-(--muted) hover:text-(--foreground)',
          ))}
        >
          {option.label}
        </Button>
      ))}
    </div>
  )
}

/** Rows under the selected scope (for Chats: Chats, Direct messages, Channels). */
export function scopeChildren(nav: SecondaryPanelNav | undefined, scope: PanelScope): ReadonlyArray<InlineNavItem> {
  if (!nav) return []
  const row = nav.items.find((item) => item.id === scope)
  if (row?.children?.length) return row.children
  return []
}

export interface UnifiedSidebarProps {
  brand: ReactNode
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  items: readonly PrimaryRailItem[]
  footerItems?: readonly PrimaryRailItem[]
  panelKind: string | null
  panelNav?: SecondaryPanelNav
  panelAction?: SidebarResourceAction | null
  /** New actions per section id, for pages whose sections each create their own kind of item. */
  sectionActions?: Readonly<Record<string, SidebarResourceAction | null>>
  /** Renders one section's own list; without it only the selected section shows the page list. */
  renderSection?: (id: string) => ReactNode
  /** Sections for a tabs page, whose subviews are header tabs (Work lists its tasks this way). */
  sectionRows?: ReadonlyArray<InlineNavItem>
  onSearch?: (() => void) | null
  activityOnly?: boolean
  onToggleActivity?: () => void
  scope: PanelScope
  /** Show the Workspace | Personal switch. Off when the workspace has no Workspace mode (Free or Personal plan). */
  modeSwitch?: boolean
  account: ReactNode
  /** A setup checklist, above the account. */
  setup?: ReactNode
  /** Toggle collapse with Cmd/Ctrl+B. */
  keyboardShortcut?: boolean
  resizable?: boolean
  /** List More pages as plain rows (the phone drawer has no room for a side menu). */
  inlineMore?: boolean
  moreGroups?: ReadonlyArray<{ label?: string; ids: readonly string[] }>
  /** The person's own page arrangement. It replaces `moreGroups` and adds pinning and Customize to More. */
  customization?: SidebarCustomization
  settingsGroups?: ReadonlyArray<{ label: string; ids: readonly string[] }>
  /** Owns the header tabs; a second copy (the phone drawer) must not clear them when it closes. */
  publishSubviews?: boolean
  children?: ReactNode
  className?: string
}

export function useCollapseShortcut(enabled: boolean, collapsed: boolean, onCollapsedChange: (collapsed: boolean) => void) {
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'b' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
      event.preventDefault()
      onCollapsedChange(!collapsed)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled, collapsed, onCollapsedChange])
}

function SidebarHeaderBar({
  brand,
  collapsed,
  onCollapsedChange,
  onSearch,
  activityOnly,
  onToggleActivity,
}: Pick<UnifiedSidebarProps, 'brand' | 'collapsed' | 'onCollapsedChange' | 'onSearch' | 'activityOnly' | 'onToggleActivity'>) {
  return (
    <div className={cn('flex h-14 shrink-0 items-center gap-1 md:h-16', collapsed ? 'justify-center px-2' : 'pl-[22px] pr-3')}>
      {collapsed ? (
        <DelayedTooltip label="Expand sidebar" side="bottom">
          <Button
            variant="ghost"
            type="button"
            aria-label="Expand sidebar"
            onClick={() => onCollapsedChange(false)}
            className={unstyledButton('inline-flex size-8 items-center justify-center rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground)')}
          >
            <PanelLeft size={16} aria-hidden />
          </Button>
        </DelayedTooltip>
      ) : (
        <>
          <div className="min-w-0 flex-1">{brand}</div>
          {onToggleActivity ? <DelayedTooltip label="Show activity only" side="bottom"><Button variant="ghost" type="button" aria-label="Show activity only" aria-pressed={Boolean(activityOnly)} onClick={onToggleActivity} className={unstyledButton('inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground) aria-pressed:text-(--foreground) aria-pressed:bg-(--surface-subtle)')}><Bell size={16} aria-hidden /></Button></DelayedTooltip> : null}
          {onSearch ? (
            <DelayedTooltip label="Search (⌘K)" side="bottom">
              <Button
                variant="ghost"
                type="button"
                aria-label="Search"
                onClick={onSearch}
                className={unstyledButton('inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground)')}
              >
                <Search size={16} aria-hidden />
              </Button>
            </DelayedTooltip>
          ) : null}
          <DelayedTooltip label="Collapse sidebar (⌘B)" side="bottom">
            <Button
              variant="ghost"
              type="button"
              aria-label="Collapse sidebar"
              onClick={() => onCollapsedChange(true)}
              className={unstyledButton('inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground)')}
            >
              <PanelLeft size={16} aria-hidden />
            </Button>
          </DelayedTooltip>
        </>
      )}
    </div>
  )
}

/**
 * The default app sidebar: brand, Personal/Workspace, the main pages (Files and Extensions under More), then the
 * current page's own rows and items, then the account. Subviews that are views of one page go to header tabs.
 */
/** Splits the pages into the sidebar's own rows and More, by the person's arrangement when there is one. */
function arrangeSidebarItems(items: readonly PrimaryRailItem[], moreGroups: readonly MoreGroup[], customization?: SidebarCustomization) {
  const groupedMoreItems = groupMoreItems(items, customization ? [{ ids: customization.more }] : moreGroups)
  if (customization) {
    const mainItems = [...items.filter((item) => item.id === 'settings-close'), ...orderSidebarItems(items, customization.pinned)]
    return { groupedMoreItems, mainItems, inlineItems: [...mainItems, ...orderSidebarItems(items, customization.more)] }
  }
  const moreItemIds = new Set(groupedMoreItems.flatMap((group) => group.items.map((item) => item.id)))
  return { groupedMoreItems, mainItems: items.filter((item) => !moreItemIds.has(item.id)), inlineItems: items }
}

export function UnifiedSidebar({
  brand,
  collapsed,
  onCollapsedChange,
  items,
  footerItems = [],
  panelKind,
  panelNav,
  panelAction,
  sectionActions,
  renderSection,
  sectionRows,
  onSearch,
  activityOnly,
  onToggleActivity,
  scope,
  modeSwitch = true,
  account,
  setup,
  keyboardShortcut = false,
  resizable = false,
  inlineMore = false,
  moreGroups = DEFAULT_MORE_GROUPS,
  customization,
  settingsGroups,
  publishSubviews = true,
  children,
  className,
}: UnifiedSidebarProps) {
  const { rememberScope } = useShellAdapter()
  const [width, setWidth] = useState(264)
  const [resizing, setResizing] = useState(false)
  const settingsNav = panelKind === 'settings' ? panelNav : undefined
  const settingsBack = items.find((item) => item.id === 'settings-close')
  const { groupedMoreItems, mainItems, inlineItems } = arrangeSidebarItems(items, moreGroups, customization)
  const scopedNav = panelKind && panelKind !== 'settings' ? panelNav : undefined
  const rows = scopeChildren(scopedNav, scope)
  const tabsPage = Boolean(panelKind && TAB_PANEL_KINDS.has(panelKind))

  useCollapseShortcut(keyboardShortcut, collapsed, onCollapsedChange)

  useEffect(() => {
    if (!publishSubviews) return
    if (!tabsPage || !scopedNav || rows.length === 0) {
      publishPageSubviews(null)
      return
    }
    publishPageSubviews({
      items: rows,
      activeId: scopedNav.activeChildId ?? scopedNav.activeId,
      pendingId: scopedNav.pendingId,
      onSelect: scopedNav.onSelect,
    })
  }, [publishSubviews, rows, scopedNav, tabsPage])
  useEffect(() => (publishSubviews ? () => publishPageSubviews(null) : undefined), [publishSubviews])

  const changeScope = (next: PanelScope) => {
    if (next === scope) return
    if (scopedNav) scopedNav.onSelect(next)
    else rememberScope(next)
  }
  const activePage = items.find((item) => item.active)
  const pageTitle = activePage?.label ?? ''

  return (
    <Sidebar
      aria-label="Sidebar"
      data-collapsed={collapsed}
      style={{ '--sidebar-resized-width': `${width}px` } as CSSProperties}
      className={cn('border-r-0', collapsed ? 'w-14' : 'w-(--sidebar-resized-width)', className, resizing && 'transition-none')}
    >
      {resizable && !collapsed ? <PanelResizeHandle edge="right" width={width} onResize={setWidth} onResizingChange={setResizing} livePreview minWidth={220} maxWidth={420} label="Resize left sidebar" /> : null}
      <SidebarHeaderBar brand={brand} collapsed={collapsed} onCollapsedChange={onCollapsedChange} onSearch={settingsNav ? null : onSearch} activityOnly={activityOnly} onToggleActivity={settingsNav ? undefined : onToggleActivity} />
      {collapsed || settingsNav || !modeSwitch ? null : <ScopeToggle scope={scope} onChange={changeScope} />}
      {settingsNav ? (
        <SidebarContent>
          <SettingsSidebarNav nav={settingsNav} collapsed={collapsed} onBack={settingsBack?.onSelect} settingsGroups={settingsGroups} />
        </SidebarContent>
      ) : (
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {(inlineMore ? inlineItems : mainItems).map((item) => <NavRow key={item.id} item={item} collapsed={collapsed} />)}
            {inlineMore ? null : <MoreMenu groups={groupedMoreItems} collapsed={collapsed} items={items} customization={customization} />}
          </SidebarMenu>
        </SidebarGroup>
        {collapsed ? null : (
          <PageSections nav={tabsPage ? undefined : scopedNav} rows={tabsPage ? sectionRows ?? [] : rows} title={pageTitle} action={panelAction} sectionActions={sectionActions} renderSection={renderSection}>
            {children}
          </PageSections>
        )}
      </SidebarContent>
      )}
      <SidebarFooter className="border-t-0">
        {footerItems.length > 0 && !settingsNav ? (
          <SidebarMenu>
            {footerItems.map((item) => <NavRow key={item.id} item={item} collapsed={collapsed} />)}
          </SidebarMenu>
        ) : null}
        {setup}
        {account}
      </SidebarFooter>
    </Sidebar>
  )
}
