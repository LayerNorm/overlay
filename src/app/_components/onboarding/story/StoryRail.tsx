import { useState, type ReactNode, type RefObject } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@overlay/ui/primitives'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { IN_MORE, RAIL, type RailKey } from './story-content'
import styles from './story.module.css'

/** The app's sidebar while it is being built: hidden, then filling up on the tour. */
export type Sidebar = {
  shown: boolean
  lit: ReadonlySet<string>
  current: RailKey | null
  badge: boolean
  /** The place whose name shows beside it: the one that has just landed. */
  tip: string | null
  /** What More's open menu lists. It is closed when empty. */
  menu: readonly string[]
}

/** A place's name in the app's own tooltip, on hover or while the tour is on it. */
function Named({ label, shown, ready, children }: { label: string; shown: boolean; ready: boolean; children: ReactNode }) {
  const [hovered, setHovered] = useState(false)
  return <Tooltip open={shown || (ready && hovered)} onOpenChange={setHovered}>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side="right" sideOffset={8} className="bg-(--menu-fill) text-xs text-(--foreground)">{label}</TooltipContent>
  </Tooltip>
}

/** The same narrow strip of icons as the app's sidebar (DoubleSidebar), with More's menu open while the tour fills it. */
export function StoryRail({ sidebar, landing, slots, initial }: { sidebar: Sidebar; landing: string | null; slots: RefObject<Map<string, HTMLSpanElement>>; initial: string }) {
  const hold = (key: string) => (node: HTMLSpanElement | null) => { if (node) slots.current.set(key, node); else slots.current.delete(key) }
  return <TooltipProvider>
    <nav className={styles.rail} aria-hidden>
      <span className={styles.railMark}><OverlayMark size={22} label="" /></span>
      {RAIL.map(({ key, label, Icon }) => <span key={key} className={styles.place}>
        <Named label={label} shown={sidebar.tip === key} ready={sidebar.lit.has(key) && !(key === 'more' && sidebar.menu.length)}>
          <span ref={hold(key)} className={styles.slot} data-on={sidebar.lit.has(key)} data-land={landing === key} data-current={sidebar.current === key || (key === 'more' && sidebar.menu.length > 0)}>
            <Icon size={21} />{key === 'work' && sidebar.badge ? <b className={styles.badge}>1</b> : null}
          </span>
        </Named>
        {key === 'more' && sidebar.menu.length ? <span className={styles.menu}>
          {IN_MORE.filter((item) => sidebar.menu.includes(item.key)).map((item) => <span key={item.key} className={styles.menuRow} data-on={sidebar.lit.has(item.key)}>
            <span ref={hold(item.key)} className={styles.menuIcon} data-land={landing === item.key}><item.Icon size={16} /></span>{item.label}
          </span>)}
        </span> : null}
      </span>)}
      <span className={styles.avatar}>{initial}</span>
    </nav>
  </TooltipProvider>
}
