'use client'

import { useContext, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { Check, ChevronDown, Ellipsis, Loader2 } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Popover, PopoverContent, PopoverTrigger } from '@overlay/ui/primitives'
import { AppBreadcrumbContext, AppBreadcrumbs, type AppBreadcrumbItem, type AppHeaderViews } from './AppBreadcrumbs'

export interface AppScreenHeaderProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode
  /** Pages above this one, before the title. */
  breadcrumbs?: AppBreadcrumbItem[]
  /** Inside the pill, before the title. */
  icon?: ReactNode
  /** Quiet text after the title, such as a count. */
  metadata?: ReactNode
  /** What the pill opens: `true` for the page's own views, or a list of its own. */
  views?: boolean | AppHeaderViews
  /** Replaces the title pill. */
  pill?: ReactNode
  /** Beside the sidebar button, such as Back. */
  leading?: ReactNode
  search?: ReactNode
  /** Controls that move behind three dots on a narrow window. */
  extras?: ReactNode
  actions?: ReactNode
  /** Floats over what scrolls under it; the page pads its own top by `--bar-inset`. */
  float?: boolean
}

/** Whether what scrolls under a floating header has moved, so the blur appears only then. */
function useScrolledUnder(enabled: boolean) {
  const ref = useRef<HTMLElement>(null)
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const header = ref.current
    const page = header?.parentElement
    if (!enabled || !header || !page) return
    const onScroll = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || target.scrollHeight <= target.clientHeight) return
      if (target.getBoundingClientRect().top > header.getBoundingClientRect().top + 24) return
      setScrolled(target.scrollTop > 6)
    }
    page.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => page.removeEventListener('scroll', onScroll, { capture: true })
  }, [enabled])
  return { ref, scrolled }
}

function ViewsPill({ views, title, icon, metadata }: Pick<AppScreenHeaderProps, 'title' | 'icon' | 'metadata'> & { views: AppHeaderViews }) {
  return (
    <DropdownMenu>
      <h1 className="m-0 flex min-w-0">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" type="button" data-pill className="screen-bar-pill floating-glass">
            {icon}
            <span className="min-w-0 truncate">{title}</span>
            {metadata ? <span className="screen-bar-meta">{metadata}</span> : null}
            <ChevronDown size={14} aria-hidden className="shrink-0 text-(--muted-light)" />
          </Button>
        </DropdownMenuTrigger>
      </h1>
      <DropdownMenuContent align="center" sideOffset={8} className="min-w-44">
        {views.items.map((item) => {
          const active = item.id === views.activeId
          const Icon = views.pendingId === item.id ? Loader2 : item.icon
          return (
            <DropdownMenuItem key={item.id} disabled={item.locked} aria-current={active || undefined} onSelect={() => { if (!active) views.onSelect(item.id) }}>
              {Icon ? <Icon size={15} aria-hidden className={views.pendingId === item.id ? 'animate-spin' : undefined} /> : null}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {active ? <Check size={14} aria-hidden /> : null}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function TitlePill({ title, breadcrumbs, icon, metadata, views }: Pick<AppScreenHeaderProps, 'title' | 'breadcrumbs' | 'icon' | 'metadata' | 'views'>) {
  const context = useContext(AppBreadcrumbContext)
  const menu = views === true ? context.views : views || null
  if (menu && menu.items.length > 1) {
    return <ViewsPill views={menu} title={title} icon={icon} metadata={metadata} />
  }
  if (!title && !icon && !breadcrumbs?.length && context.items.length === 0) return null
  return (
    <div data-pill className="screen-bar-pill floating-glass">
      {icon}
      <AppBreadcrumbs asHeading title={title} items={breadcrumbs} />
      {metadata ? <span className="screen-bar-meta">{metadata}</span> : null}
    </div>
  )
}

function Extras({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="screen-bar-group max-md:hidden">{children}</div>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" type="button" aria-label="More options" className="md:hidden"><Ellipsis size={16} aria-hidden /></Button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} aria-label="More options" className="flex w-auto max-w-[calc(100vw-24px)] flex-wrap items-center gap-2 p-2">{children}</PopoverContent>
      </Popover>
    </>
  )
}

/**
 * Every page's header: the sidebar button on the left, the page's name in a pill in the middle, and its actions on the
 * right. The buttons are glass, so the same bar can float over a page that scrolls under it (`float`).
 */
export function AppScreenHeader({
  title, breadcrumbs, icon, metadata, views, pill, leading, search, extras, actions,
  float = false, className, children, ...props
}: AppScreenHeaderProps) {
  const context = useContext(AppBreadcrumbContext)
  const { ref, scrolled } = useScrolledUnder(float)
  return (
    <header ref={ref} data-slot="app-screen-header" data-float={float || undefined} className={cn('screen-bar', className)} {...props}>
      {float ? <div aria-hidden className="floating-veil" data-shown={scrolled} /> : null}
      <div className="screen-bar-row">
        <div className="screen-bar-side">{context.leading}{leading}</div>
        <div className="screen-bar-middle">
          {pill ?? <TitlePill title={title} breadcrumbs={breadcrumbs} icon={icon} metadata={metadata} views={views} />}
        </div>
        <div className="screen-bar-side justify-end">
          {search}
          {extras ? <Extras>{extras}</Extras> : null}
          {actions ? <div className="screen-bar-group">{actions}</div> : null}
        </div>
      </div>
      {children}
    </header>
  )
}
