'use client'

import { useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Ellipsis } from '@overlay/ui/icons'
import { cn } from '@overlay/ui'
import { Button, Popover, PopoverContent, PopoverTrigger, SidebarContent, SidebarMenu } from '@overlay/ui/primitives'
import { useShellAdapter } from '../adapter'
import type { PanelScope, PrimaryRailItem } from '../types'
import { orderSidebarItems } from './CustomizeSidebarDialog'
import { PanelBody, PanelHeader, type DoubleSidebarProps } from './DoubleSidebar'
import { ModeSwitch } from './ModeSwitch'
import { SelectionGlide } from './SelectionGlide'
import { NavRow, PageDot } from './UnifiedSidebar'

const TAB_COUNT = 3
const TAB = 'relative h-[50px] min-w-0 flex-1 flex-col gap-[3px] rounded-xl p-0 text-[11px] font-medium leading-none text-(--muted) hover:bg-transparent hover:text-(--foreground) data-[active=true]:text-(--foreground)'

/** The first pages are tabs; the rest open from More. A person's own order decides which. */
export function splitTabs(items: readonly PrimaryRailItem[], customization: DoubleSidebarProps['customization']) {
  const pages = items.filter((item) => item.id !== 'settings-close')
  const ordered = customization
    ? [...orderSidebarItems(pages, customization.pinned), ...orderSidebarItems(pages, customization.more)]
    : pages
  return { tabs: ordered.slice(0, TAB_COUNT), more: ordered.slice(TAB_COUNT) }
}

function TabContent({ item, label = item.label }: { item: Pick<PrimaryRailItem, 'icon' | 'pending' | 'label' | 'attention' | 'badgeCount'>; label?: string }) {
  const Icon = item.pending ? Loader2 : item.icon
  return (
    <>
      <span className="relative flex">
        <Icon size={20} aria-hidden className={item.pending ? 'animate-spin' : undefined} />
        <PageDot item={item} />
      </span>
      <span className="max-w-full truncate leading-[14px]">{label}</span>
    </>
  )
}

export interface TabbedSidebarProps extends Omit<DoubleSidebarProps, 'railBrand' | 'panelId' | 'collapsed' | 'onCollapsedChange' | 'brand' | 'resizable' | 'keyboardShortcut'> {
  children?: ReactNode
}

/** The whole app's navigation in one narrow column: pages as tabs, the open page's list, then the account. */
export function TabbedSidebar({
  title, items, panelKind, panelNav, panelAction, sectionActions, renderSection, sectionRows, onSearch, activityOnly,
  onToggleActivity, scope, modeSwitch = true, account, settingsGroups, customization, themePreset, className, children,
}: TabbedSidebarProps) {
  const { rememberScope } = useShellAdapter()
  const [moreOpen, setMoreOpen] = useState(false)
  const { tabs, more } = splitTabs(items, customization)
  const openMore = more.find((item) => item.active)
  const changeScope = (next: PanelScope) => {
    if (panelNav && panelKind !== 'settings') panelNav.onSelect(next)
    else rememberScope(next)
  }
  return (
    <div data-tabbed-sidebar data-shell-preset={themePreset} className={cn('double-sidebar flex h-full min-h-0 flex-col', className)}>
      <PanelHeader title={title} activityOnly={activityOnly} onToggleActivity={onToggleActivity} onSearch={onSearch} panelAction={panelAction} className="h-14 min-h-14 pt-1" />
      <nav aria-label="Primary" className="mx-2.5 mb-2 shrink-0 rounded-[15px] bg-(--shell-fill) p-[3px]">
        <SelectionGlide highlightClassName="tabbed-sidebar-highlight">
          <div className="flex">
            {tabs.map((item) => (
              <Button key={item.id} variant="ghost" type="button" data-active={item.active} aria-current={item.active ? 'page' : undefined} aria-label={item.attention ? `${item.label}, needs your answer` : item.label} data-tour={item.dataTour} disabled={item.disabled} onClick={() => { if (!item.active || item.id === 'chat') item.onSelect() }} className={TAB}>
                <TabContent item={item} />
              </Button>
            ))}
            {more.length > 0 ? (
              <Popover open={moreOpen} onOpenChange={setMoreOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" type="button" data-active={Boolean(openMore)} data-tour="nav-more" className={TAB}>
                    <TabContent item={openMore ?? { icon: Ellipsis, label: 'More' }} />
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="end" className="w-52 p-1">
                  <SidebarMenu>
                    {more.map((item) => <NavRow key={item.id} item={{ ...item, onSelect: () => { setMoreOpen(false); item.onSelect() } }} collapsed={false} tooltip={false} />)}
                  </SidebarMenu>
                </PopoverContent>
              </Popover>
            ) : null}
          </div>
        </SelectionGlide>
      </nav>
      <SidebarContent className="pb-3">
        <PanelBody title={title} items={items} panelKind={panelKind} panelNav={panelNav} scope={scope} sectionActions={sectionActions} renderSection={renderSection} sectionRows={sectionRows} settingsGroups={settingsGroups}>
          {children}
        </PanelBody>
      </SidebarContent>
      <div className="flex h-16 shrink-0 items-center gap-2 border-t border-(--shell-outline) pl-2 pr-3">
        <div className="min-w-0 flex-1">{account}</div>
        {modeSwitch ? <ModeSwitch scope={scope} onChange={changeScope} orientation="row" /> : null}
      </div>
    </div>
  )
}
